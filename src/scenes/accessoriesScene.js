const { Scenes, Markup } = require('telegraf');
const fs = require('fs');
const path = require('path');
const keyboards = require('../keyboards/keyboards');
const { findUser } = require('../utils/userManagement');
const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const accessoriesPath = path.join(__dirname, '../data/accessories.json');

const accessoriesScene = new Scenes.BaseScene('accessoriesScene');

// Загрузка/сохранение фурнитуры
const loadAccessories = () => {
  try {
    return JSON.parse(fs.readFileSync(accessoriesPath));
  } catch (e) {
    console.error('Error loading accessories:', e);
    return [];
  }
};

const saveAccessories = (accessories) => {
  fs.writeFileSync(accessoriesPath, JSON.stringify(accessories, null, 2));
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

// Главное меню фурнитуры
accessoriesScene.enter(async (ctx) => {
  const accessories = loadAccessories();
  // Используем safeEdit для первого сообщения в сцене
  if (ctx.scene.state.mainMessage) { // Если сообщение уже передано из index.js
    await safeEdit(
      ctx,
      '🔩 Управление фурнитурой:',
      accessoriesKeyboard(accessories)
    );
  } else {
    // Если сцена запускается напрямую (например, для тестирования) и mainMessage не передано
    const newMsg = await ctx.reply('🔩 Управление фурнитурой:', accessoriesKeyboard(accessories));
    ctx.scene.state.mainMessage = newMsg;
  }
});

const accessoriesKeyboard = (accessories) => {
  const buttons = accessories.map(a => [
    Markup.button.callback(`${a.name} - ${a.price} сом`, `edit_accessory_${a.id}`)
  ]);
  
  buttons.push([
    Markup.button.callback('➕ Добавить фурнитуру', 'add_accessory'),
    Markup.button.callback('🔙 В меню', 'exit_to_menu')
  ]);
  
  return Markup.inlineKeyboard(buttons);
};

// Добавление фурнитуры
accessoriesScene.action('add_accessory', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите название и цену фурнитуры в формате: "Название 100"',
    Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', 'back_to_accessories')]
    ])
  );
  ctx.scene.state.waitingForAccessory = true;
});

// Редактирование фурнитуры
accessoriesScene.action(/^edit_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const accessory = loadAccessories().find(a => a.id === accessoryId);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
    editAccessoryKeyboard(accessory)
  );
});

const editAccessoryKeyboard = (accessory) => {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('✏️ Название', `change_name_${accessory.id}`),
      Markup.button.callback('💵 Цена', `change_price_${accessory.id}`)
    ],
    [
      Markup.button.callback('❌ Удалить', `delete_accessory_${accessory.id}`),
      Markup.button.callback('🔙 Назад', 'back_to_accessories')
    ]
  ]);
};

// Обработчики изменений
accessoriesScene.action(/^change_(name|price)_(\d+)$/, async (ctx) => {
  const field = ctx.match[1];
  const accessoryId = parseInt(ctx.match[2]);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `Введите новое ${field === 'name' ? 'название' : 'цену'} для фурнитуры:`,
    Markup.inlineKeyboard([
      [Markup.button.callback('❌ Отмена', `edit_accessory_${accessoryId}`)]
    ])
  );
  
  ctx.scene.state.editing = { accessoryId, field };
});

accessoriesScene.action(/^delete_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const accessories = loadAccessories().filter(a => a.id !== accessoryId);
  saveAccessories(accessories);
  
  await ctx.answerCbQuery('Фурнитура удалена!');
  await safeEdit(
    ctx,
    '🔩 Управление фурнитурой:',
    accessoriesKeyboard(accessories)
  );
});

// Обработка текстового ввода
accessoriesScene.on('text', async (ctx) => {
  if (ctx.scene.state.waitingForAccessory) {
    const [name, price] = ctx.message.text.split(' ');
    const accessories = loadAccessories();
    
    accessories.push({
      id: Date.now(),
      name,
      price: parseInt(price)
    });
    
    saveAccessories(accessories);
    await ctx.deleteMessage();
    
    await safeEdit(
      ctx,
      '🔩 Управление фурнитурой:',
      accessoriesKeyboard(accessories)
    );
    ctx.scene.state.waitingForAccessory = false;
  }
  else if (ctx.scene.state.editing) {
    const { accessoryId, field } = ctx.scene.state.editing;
    const accessories = loadAccessories();
    const accessory = accessories.find(a => a.id === accessoryId);
    
    if (field === 'name') {
      accessory.name = ctx.message.text;
    } else {
      accessory.price = parseInt(ctx.message.text);
    }
    
    saveAccessories(accessories);
    await ctx.deleteMessage();
    
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
      editAccessoryKeyboard(accessory)
    );
    ctx.scene.state.editing = null;
  }
});

// Навигация
accessoriesScene.action('back_to_accessories', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '🔩 Управление фурнитурой:',
    accessoriesKeyboard(loadAccessories())
  );
});

accessoriesScene.action('exit_to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  // Удаляем сообщение сцены фурнитуры
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined; // Очищаем ссылку
    } catch (e) {
      console.warn('Не удалось удалить сообщение сцены accessoriesScene при выходе в меню:', e);
    }
  }
  // Отправляем новое главное меню
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;

  const newMainMenuMsg = await ctx.reply('Главное меню:', await keyboards.mainMenu(isAdmin));
  ctx.session.mainMessage = newMainMenuMsg;

  ctx.scene.leave();
});

module.exports = { accessoriesScene };