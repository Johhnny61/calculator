const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const { loadFabricsData, addFabric, updateFabric, deleteFabric, resetFabricsToDefault, safeEdit } = require('../utils/helpers');
const logger = require('../utils/logger');
const { findUser } = require('../utils/userManagement');
const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const scene = new Scenes.BaseScene('fabricsManager');

// Главное меню тканей
scene.enter(async (ctx) => {
  const userId = ctx.from.id;
  const fabrics = await loadFabricsData(userId);

  // Удаляем предыдущее сообщение, если оно есть, чтобы гарантировать чистое состояние
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
    } catch (e) {
      logger.warn('Не удалось удалить предыдущее mainMessage при входе в fabricsScene:', e);
    }
  }

  // Всегда отправляем новое сообщение и сохраняем его как mainMessage для этой сцены
  const newMsg = await ctx.reply('📦 Управление тканями:', fabricsKeyboard(fabrics));
  ctx.scene.state.mainMessage = newMsg;
});

const fabricsKeyboard = (fabrics) => {
  const buttons = fabrics.map(f => Markup.button.callback(`${f.name} - ${f.price} $`, `edit_fabric_${f.id}`));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  rows.push([
    Markup.button.callback('➕ Добавить ткань', 'add_fabric'),
    Markup.button.callback('🔄 Сбросить цены', 'reset_fabrics'),
  ]);
  rows.push([
    Markup.button.callback('🔙 В меню', 'to_menu')
  ]);
  
  return Markup.inlineKeyboard(rows);
};

// Добавление ткани
scene.action('add_fabric', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите название и цену ткани в формате: "Название 100"',
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForFabric = true;
});

// Редактирование ткани
scene.action(/^edit_fabric_(\d+)$/, async (ctx) => {
  const fabricId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const fabrics = await loadFabricsData(userId);
  const fabric = fabrics.find(f => f.id === fabricId);
  
  if (fabric) {
    await ctx.answerCbQuery();
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${fabric.name} - ${fabric.price} $`,
      editFabricKeyboard(fabric)
    );
  } else {
    logger.warn(`Ткань с ID ${fabricId} не найдена для редактирования.`);
    await ctx.answerCbQuery('Ткань не найдена. Попробуйте снова.');
    await safeEdit(ctx, 'Ткань не найдена. Попробуйте снова.', fabricsKeyboard(await loadFabricsData(userId)));
  }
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
    keyboards.backAndMainMenuKeyboard()
  );
  
  ctx.scene.state.editing = { fabricId, field };
});

scene.action(/^delete_fabric_(\d+)$/, async (ctx) => {
  const fabricId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const success = await deleteFabric(fabricId, userId);
  
  if (success) {
    await ctx.answerCbQuery('Ткань удалена!');
  } else {
    await ctx.answerCbQuery('Ошибка при удалении ткани.');
  }

  await safeEdit(
    ctx,
    '📦 Управление тканями:',
    fabricsKeyboard(await loadFabricsData(userId))
  );
});

// Обработка текстового ввода
scene.on('text', async (ctx) => {
  const userId = ctx.from.id;
  if (ctx.scene.state.waitingForFabric) {
    const [name, priceStr] = ctx.message.text.split(' ');
    const price = parseFloat(priceStr);

    if (!name || isNaN(price) || price <= 0) {
      await ctx.deleteMessage();
      const newMsg = await safeEdit(ctx, '⚠️ Неверный формат. Введите название и цену (например: "Ткань_А 150.50"). Цена должна быть числом больше нуля.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      return;
    }

    const newFabric = await addFabric(name, price, userId);
    await ctx.deleteMessage();
    
    if (newFabric) {
      if (ctx.scene.state.lastValidationErrorMessageId) {
        try {
          await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
          ctx.scene.state.lastValidationErrorMessageId = undefined;
        } catch (e) {
          logger.warn('Не удалось удалить предыдущее сообщение об ошибке валидации:', e);
        }
      }
      await safeEdit(
        ctx,
        '📦 Управление тканями:',
        fabricsKeyboard(await loadFabricsData(userId))
      );
      ctx.scene.state.waitingForFabric = false;
    } else {
      const newMsg = await safeEdit(ctx, 'Ошибка при добавлении ткани. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }

  }
  else if (ctx.scene.state.editing) {
    const { fabricId, field } = ctx.scene.state.editing;
    let fabrics = await loadFabricsData(userId);
    let fabric = fabrics.find(f => f.id === fabricId);
    
    if (fabric) {
      let success = false;
      if (field === 'name') {
        fabric.name = ctx.message.text;
        success = await updateFabric(fabric.id, fabric.name, fabric.price, userId);
      } else if (field === 'price') {
        const newPrice = parseFloat(ctx.message.text);
        if (isNaN(newPrice) || newPrice <= 0) {
          await ctx.deleteMessage();
          const newMsg = await safeEdit(ctx, '⚠️ Цена должна быть числом больше нуля.', keyboards.backAndMainMenuKeyboard());
          ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
          return;
        }
        fabric.price = newPrice;
        success = await updateFabric(fabric.id, fabric.name, fabric.price, userId);
      }
      
      await ctx.deleteMessage();
      
      if (success) {
        if (ctx.scene.state.lastValidationErrorMessageId) {
          try {
            await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
            ctx.scene.state.lastValidationErrorMessageId = undefined;
          } catch (e) {
            logger.warn('Не удалось удалить предыдущее сообщение об ошибке валидации:', e);
          }
        }
        fabrics = await loadFabricsData(userId);
        fabric = fabrics.find(f => f.id === fabricId);
        await safeEdit(
          ctx,
          `✏️ Редактирование: ${fabric.name} - ${fabric.price} $`,
          editFabricKeyboard(fabric)
        );
        ctx.scene.state.editing = null;
      } else {
        const newMsg = await safeEdit(ctx, 'Ошибка при обновлении ткани. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      }
    } else {
      logger.warn(`Ткань с ID ${fabricId} не найдена для редактирования.`);
      await ctx.deleteMessage();
      await safeEdit(ctx, 'Ткань не найдена. Попробуйте снова.', fabricsKeyboard(await loadFabricsData(userId)));
      ctx.scene.state.editing = null;
    }
  }
  else {
    await ctx.deleteMessage();
    const newMsg = await safeEdit(ctx, 'Пожалуйста, используйте кнопки или введите запрашиваемую информацию.', keyboards.backAndMainMenuKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
  }
});

// Новая кнопка: Сброс цен на ткани
scene.action('reset_fabrics', async (ctx) => {
  const userId = ctx.from.id;
  await ctx.answerCbQuery('Сброс цен на ткани...');
  const success = await resetFabricsToDefault(userId);

  if (success) {
    await ctx.answerCbQuery('Цены на ткани сброшены до стандартных!');
  } else {
    await ctx.answerCbQuery('Ошибка при сбросе цен на ткани.');
  }

  await safeEdit(
    ctx,
    '📦 Управление тканями:',
    fabricsKeyboard(await loadFabricsData(userId))
  );
});

// Обработчик для универсальной кнопки "Назад"
scene.action('back_action', async (ctx) => {
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  if (ctx.scene.state.waitingForFabric || ctx.scene.state.editing) {
    await safeEdit(
      ctx,
      '📦 Управление тканями:',
      fabricsKeyboard(await loadFabricsData(userId))
    );
    ctx.scene.state.waitingForFabric = false;
    ctx.scene.state.editing = null; // Выходим из режима редактирования
  } else {
    // В любом другом случае возвращаемся в главное меню
    await ctx.scene.leave();
    const user = await findUser(userId);
    const isAdmin = user && user.isAdmin;
    const main_menu_msg = await safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = main_menu_msg;
  }
});

// Навигация (exit_to_menu переименовано в to_menu для унификации)
scene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.leave();
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;
  const main_menu_msg = await safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(isAdmin));
  ctx.session.mainMessage = main_menu_msg;
});

// Обработчик для кнопки "Назад" из меню редактирования ткани
scene.action('back_to_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  await safeEdit(
    ctx,
    '📦 Управление тканями:',
    fabricsKeyboard(await loadFabricsData(userId))
  );
  ctx.scene.state.editing = null; // Сбрасываем состояние редактирования
});

module.exports = scene;