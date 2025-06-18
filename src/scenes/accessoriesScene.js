const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards'); // Исправленный путь импорта
const { loadAccessoriesData, addAccessory, updateAccessory, deleteAccessory, resetAccessoriesToDefault, safeEdit } = require('../utils/helpers'); // Обновленный импорт
const logger = require('../utils/logger');
const { findUser } = require('../utils/userManagement');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const scene = new Scenes.BaseScene('accessoriesManager');

// Главное меню фурнитуры
scene.enter(async (ctx) => {
  const userId = ctx.from.id; // Получаем ID пользователя
  const accessories = await loadAccessoriesData(userId); // Передаем userId
  if (ctx.scene.state.mainMessage) {
    await safeEdit(
      ctx,
      '🔩 Управление фурнитурой:',
      accessoriesKeyboard(accessories)
    );
  } else {
    const newMsg = await ctx.reply('🔩 Управление фурнитурой:', accessoriesKeyboard(accessories));
    ctx.scene.state.mainMessage = newMsg;
  }
});

const accessoriesKeyboard = (accessories) => {
  const buttons = accessories.map(a => Markup.button.callback(`${a.name} - ${a.price} сом`, `edit_accessory_${a.id}`));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  rows.push([
    Markup.button.callback('➕ Добавить фурнитуру', 'add_accessory'),
    Markup.button.callback('🔄 Сбросить цены', 'reset_accessories'),
  ]);
  rows.push([
    Markup.button.callback('🔙 В меню', 'to_menu')
  ]);
  
  return Markup.inlineKeyboard(rows);
};

// Добавление фурнитуры
scene.action('add_accessory', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите название и цену фурнитуры в формате: "Название 100"',
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForAccessory = true;
});

// Редактирование фурнитуры
scene.action(/^edit_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id; // Получаем ID пользователя
  const accessories = await loadAccessoriesData(userId); // Передаем userId
  const accessory = accessories.find(a => a.id === accessoryId);
  
  if (accessory) {
    await ctx.answerCbQuery();
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
      editAccessoryKeyboard(accessory)
    );
  } else {
    logger.warn(`Фурнитура с ID ${accessoryId} не найдена для редактирования.`);
    await ctx.answerCbQuery('Фурнитура не найдена. Попробуйте снова.');
    await safeEdit(ctx, 'Фурнитура не найдена. Попробуйте снова.', accessoriesKeyboard(await loadAccessoriesData(userId))); // Передаем userId
  }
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
scene.action(/^change_(name|price)_(\d+)$/, async (ctx) => {
  const field = ctx.match[1];
  const accessoryId = parseInt(ctx.match[2]);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `Введите новое ${field === 'name' ? 'название' : 'цену'} для фурнитуры:`,
    keyboards.backAndMainMenuKeyboard()
  );
  
  ctx.scene.state.editing = { accessoryId, field };
});

scene.action(/^delete_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id; // Получаем ID пользователя
  const success = await deleteAccessory(accessoryId, userId); // Используем новую функцию deleteAccessory
  
  if (success) {
    await ctx.answerCbQuery('Фурнитура удалена!');
  } else {
    await ctx.answerCbQuery('Ошибка при удалении фурнитуры.');
  }

  await safeEdit(
    ctx,
    '🔩 Управление фурнитурой:',
    accessoriesKeyboard(await loadAccessoriesData(userId)) // Загружаем обновленные данные после удаления
  );
});

// Обработка текстового ввода
scene.on('text', async (ctx) => {
  const userId = ctx.from.id; // Получаем ID пользователя
  if (ctx.scene.state.waitingForAccessory) {
    const [name, priceStr] = ctx.message.text.split(' ');
    const price = parseFloat(priceStr);

    if (!name || isNaN(price) || price <= 0) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат. Введите название и цену (например: "Фурнитура_А 50.25"). Цена должна быть числом больше нуля.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }

    const newAccessory = await addAccessory(name, price, userId); // Используем новую функцию addAccessory
    await ctx.deleteMessage();
    
    if (newAccessory) {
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
        '🔩 Управление фурнитурой:',
        accessoriesKeyboard(await loadAccessoriesData(userId)) // Загружаем обновленные данные после добавления
      );
      ctx.scene.state.waitingForAccessory = false;
    } else {
      const errorMsg = await ctx.reply('Ошибка при добавлении фурнитуры. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }

  }
  else if (ctx.scene.state.editing) {
    const { accessoryId, field } = ctx.scene.state.editing;
    let accessories = await loadAccessoriesData(userId); // Передаем userId
    let accessory = accessories.find(a => a.id === accessoryId);
    
    if (accessory) {
      let success = false;
      if (field === 'name') {
        accessory.name = ctx.message.text;
        success = await updateAccessory(accessory.id, accessory.name, accessory.price, userId); // Обновляем только имя
      } else if (field === 'price') {
        const newPrice = parseFloat(ctx.message.text);
        if (isNaN(newPrice) || newPrice <= 0) {
          await ctx.deleteMessage();
          const errorMsg = await ctx.reply('⚠️ Цена должна быть числом больше нуля.', keyboards.backAndMainMenuKeyboard());
          ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
          return; // Остаемся в режиме редактирования до корректного ввода
        }
        accessory.price = newPrice;
        success = await updateAccessory(accessory.id, accessory.name, accessory.price, userId); // Обновляем только цену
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
        // Перезагружаем данные для актуализации клавиатуры
        accessories = await loadAccessoriesData(userId); 
        accessory = accessories.find(a => a.id === accessoryId); // Получаем обновленный объект фурнитуры
        await safeEdit(
          ctx,
          `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
          editAccessoryKeyboard(accessory)
        );
        ctx.scene.state.editing = null;
      } else {
        const errorMsg = await ctx.reply('Ошибка при обновлении фурнитуры. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      }
    } else {
      logger.warn(`Фурнитура с ID ${accessoryId} не найдена для редактирования.`);
      await ctx.deleteMessage();
      await safeEdit(ctx, 'Фурнитура не найдена. Попробуйте снова.', accessoriesKeyboard(await loadAccessoriesData(userId))); // Передаем userId
      ctx.scene.state.editing = null;
    }
  } else {
    // Неожиданный текстовый ввод
    await ctx.deleteMessage();
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или введите запрашиваемую информацию.', keyboards.backAndMainMenuKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

// Новая кнопка: Сброс цен на фурнитуру
scene.action('reset_accessories', async (ctx) => {
  const userId = ctx.from.id; // Получаем ID пользователя
  await ctx.answerCbQuery('Сброс цен на фурнитуру...');
  const success = await resetAccessoriesToDefault(userId); // Вызываем новую функцию сброса

  if (success) {
    await ctx.answerCbQuery('Цены на фурнитуру сброшены до стандартных!');
  } else {
    await ctx.answerCbQuery('Ошибка при сбросе цен на фурнитуру.');
  }

  // Обновляем клавиатуру, загружая стандартные данные
  await safeEdit(
    ctx,
    '🔩 Управление фурнитурой:',
    accessoriesKeyboard(await loadAccessoriesData(userId)) // Передаем userId
  );
});

// Обработчик для универсальной кнопки "Назад"
scene.action('back_action', async (ctx) => {
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  if (ctx.scene.state.waitingForAccessory) {
    // Если в режиме добавления, вернуться к главному меню фурнитуры
    await safeEdit(
      ctx,
      '🔩 Управление фурнитурой:',
      accessoriesKeyboard(await loadAccessoriesData(userId))
    );
    ctx.scene.state.waitingForAccessory = false;
  } else if (ctx.scene.state.editing) {
    // Если в режиме редактирования поля, вернуться к меню редактирования конкретной фурнитуры
    const { accessoryId } = ctx.scene.state.editing;
    const accessories = await loadAccessoriesData(userId);
    const accessory = accessories.find(a => a.id === accessoryId);
    if (accessory) {
      await safeEdit(
        ctx,
        `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
        editAccessoryKeyboard(accessory)
      );
    }
    ctx.scene.state.editing = null; // Сбросить состояние редактирования
  } else {
    // В остальных случаях вернуться в главное меню фурнитуры или в основное меню бота
    await safeEdit(
      ctx,
      '🔩 Управление фурнитурой:',
      accessoriesKeyboard(await loadAccessoriesData(userId))
    );
  }
});

// Навигация (exit_to_menu переименовано в to_menu для унификации)
scene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      ctx.scene.state.mainMessage = undefined; 
    } catch (e) {
      logger.warn('Не удалось удалить сообщение сцены accessoriesScene при выходе в меню:', e);
    }
  }
  ctx.scene.leave();
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;
  const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
  ctx.session.mainMessage = msg;
});

module.exports = scene;