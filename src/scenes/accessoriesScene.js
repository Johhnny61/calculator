const { Scenes, Markup } = require('telegraf');
const fs = require('fs');
const path = require('path');
const keyboards = require('../keyboards/keyboards');
const { findUser } = require('../utils/userManagement');
const logger = require('../utils/logger');
const helpers = require('../utils/helpers');
const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const accessoriesPath = path.join(__dirname, '../data/accessories.json');

const accessoriesScene = new Scenes.BaseScene('accessoriesScene');

// Загрузка/сохранение фурнитуры
const loadAccessories = () => {
  try {
    return JSON.parse(fs.readFileSync(accessoriesPath));
  } catch (e) {
    logger.error('Error loading accessories:', e);
    return [];
  }
};

const saveAccessories = (accessories) => {
  fs.writeFileSync(accessoriesPath, JSON.stringify(accessories, null, 2));
};

// Главное меню фурнитуры
accessoriesScene.enter(async (ctx) => {
  const accessories = loadAccessories();
  // Так как мы приходим из materialsScene, ctx.session.mainMessage уже должен быть.
  // Используем глобальный helpers.safeEdit
  await helpers.safeEdit(ctx, '🔩 Управление фурнитурой:', accessoriesKeyboard(accessories));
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
  await helpers.safeEdit(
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
  await helpers.safeEdit(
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
  await helpers.safeEdit(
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
  await helpers.safeEdit(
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
    
    await helpers.safeEdit(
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
    
    await helpers.safeEdit(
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
  await helpers.safeEdit(
    ctx,
    '🔩 Управление фурнитурой:',
    accessoriesKeyboard(loadAccessories())
  );
});

accessoriesScene.action('exit_to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  // Просто выходим в предыдущую сцену (materialsScene)
  await ctx.scene.enter('materialsScene');
});

module.exports = { accessoriesScene };