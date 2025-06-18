const { Scenes, Markup } = require('telegraf');
const fs = require('fs');
const path = require('path');
const getMainMenuKeyboard = require('../keyboards/mainMenuKeyboard');
const { loadUsers, saveUsers } = require('../utils/userManagement');
const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const fabricsPath = path.join(__dirname, '../data/fabrics.json');

const scene = new Scenes.BaseScene('fabricsManager');

// Загрузка/сохранение тканей
const loadFabrics = () => {
  try {
    return JSON.parse(fs.readFileSync(fabricsPath));
  } catch (e) {
    console.error('Error loading fabrics:', e);
    return [];
  }
};

const saveFabrics = (fabrics) => {
  fs.writeFileSync(fabricsPath, JSON.stringify(fabrics, null, 2));
};

// Универсальная функция безопасного редактирования сообщения
async function safeEdit(ctx, text, extra) {
  const messageToEdit = ctx.scene.state.mainMessage;

  if (messageToEdit && typeof messageToEdit === 'object' && 'message_id' in messageToEdit) {
    try {
      await ctx.telegram.editMessageText(
        ctx.chat.id,
        messageToEdit.message_id,
        undefined, // inline_message_id is undefined for regular messages
        text,
        extra
      );
    } catch (e) {
      // Если редактирование не удалось (например, сообщение удалено), отправляем новое
      console.error('Не удалось отредактировать существующее сообщение, отправляю новое:', e);
      const newMsg = await ctx.reply(text, extra);
      ctx.scene.state.mainMessage = newMsg;
    }
  } else {
    // Если mainMessage нет или оно недействительно, отправляем новое сообщение
    console.warn('Не найдено действительное mainMessage, отправляю новое сообщение.');
    const newMsg = await ctx.reply(text, extra);
    ctx.scene.state.mainMessage = newMsg;
  }
}

// Главное меню тканей
scene.enter(async (ctx) => {
  const fabrics = loadFabrics();
  // Используем safeEdit для первого сообщения в сцене
  if (ctx.scene.state.mainMessage) { // Если сообщение уже передано из index.js
    await safeEdit(
      ctx,
      '📦 Управление тканями:',
      fabricsKeyboard(fabrics)
    );
  } else {
    // Если сцена запускается напрямую (например, для тестирования) и mainMessage не передано
    const newMsg = await ctx.reply('📦 Управление тканями:', fabricsKeyboard(fabrics));
    ctx.scene.state.mainMessage = newMsg;
  }
});

const fabricsKeyboard = (fabrics) => {
  const buttons = fabrics.map(f => [
    Markup.button.callback(`${f.name} - ${f.price} сом`, `edit_fabric_${f.id}`)
  ]);
  
  buttons.push([
    Markup.button.callback('➕ Добавить ткань', 'add_fabric'),
    Markup.button.callback('🔙 В меню', 'exit_to_menu')
  ]);
  
  return Markup.inlineKeyboard(buttons);
};

// Добавление ткани
scene.action('add_fabric', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите название и цену ткани в формате: "Название 100"',
    Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', 'back_to_fabrics')]
    ])
  );
  ctx.scene.state.waitingForFabric = true;
});

// Редактирование ткани
scene.action(/^edit_fabric_(\d+)$/, async (ctx) => {
  const fabricId = parseInt(ctx.match[1]);
  const fabric = loadFabrics().find(f => f.id === fabricId);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `✏️ Редактирование: ${fabric.name} - ${fabric.price} сом`,
    editFabricKeyboard(fabric)
  );
});

const editFabricKeyboard = (fabric) => {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('✏️ Название', `change_name_${fabric.id}`),
      Markup.button.callback('💵 Цена', `change_price_${fabric.id}`)
    ],
    [
      Markup.button.callback('❌ Удалить', `delete_fabric_${fabric.id}`),
      Markup.button.callback('🔙 Назад', 'back_to_fabrics')
    ]
  ]);
};

// Обработчики изменений
scene.action(/^change_(name|price)_(\d+)$/, async (ctx) => {
  const field = ctx.match[1];
  const fabricId = parseInt(ctx.match[2]);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `Введите новое ${field === 'name' ? 'название' : 'цену'} для ткани:`,
    Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', `edit_fabric_${fabricId}`)]
    ])
  );
  
  ctx.scene.state.editing = { fabricId, field };
});

scene.action(/^delete_fabric_(\d+)$/, async (ctx) => {
  const fabricId = parseInt(ctx.match[1]);
  const fabrics = loadFabrics().filter(f => f.id !== fabricId);
  saveFabrics(fabrics);
  
  await ctx.answerCbQuery('Ткань удалена!');
  await safeEdit(
    ctx,
    '📦 Управление тканями:',
    fabricsKeyboard(fabrics)
  );
});

// Обработка текстового ввода
scene.on('text', async (ctx) => {
  if (ctx.scene.state.waitingForFabric) {
    const [name, price] = ctx.message.text.split(' ');
    const fabrics = loadFabrics();
    
    fabrics.push({
      id: Date.now(),
      name,
      price: parseInt(price)
    });
    
    saveFabrics(fabrics);
    await ctx.deleteMessage();
    
    await safeEdit(
      ctx,
      '📦 Управление тканями:',
      fabricsKeyboard(fabrics)
    );
    ctx.scene.state.waitingForFabric = false;
  }
  else if (ctx.scene.state.editing) {
    const { fabricId, field } = ctx.scene.state.editing;
    const fabrics = loadFabrics();
    const fabric = fabrics.find(f => f.id === fabricId);
    
    if (field === 'name') {
      fabric.name = ctx.message.text;
    } else {
      fabric.price = parseInt(ctx.message.text);
    }
    
    saveFabrics(fabrics);
    await ctx.deleteMessage();
    
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${fabric.name} - ${fabric.price} сом`,
      editFabricKeyboard(fabric)
    );
    ctx.scene.state.editing = null;
  }
});

// Навигация
scene.action('back_to_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '📦 Управление тканями:',
    fabricsKeyboard(loadFabrics())
  );
});

scene.action('exit_to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  // Удаляем сообщение сцены тканей
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined; // Очищаем ссылку
    } catch (e) {
      console.warn('Не удалось удалить сообщение сцены fabricsManager при выходе в меню:', e);
    }
  }
  // Отправляем новое главное меню
  const userId = ctx.from.id;
  const users = loadUsers();
  const user = users.find(u => u.id === userId);
  const isAdmin = user && user.id === ADMIN_ID;

  const newMainMenuMsg = await ctx.reply('Главное меню:', getMainMenuKeyboard(isAdmin)); // Используем новую функцию
  ctx.session.mainMessage = newMainMenuMsg;

  ctx.scene.leave();
});

module.exports = scene;