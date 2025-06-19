const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const { loadAccessoriesData, addAccessory, updateAccessory, deleteAccessory, resetAccessoriesToDefault, safeEdit } = require('../utils/helpers');
const logger = require('../utils/logger');
const { findUser } = require('../utils/userManagement');

const accessoriesScene = new Scenes.BaseScene('accessoriesScene');

// Главное меню фурнитуры
accessoriesScene.enter(async (ctx) => {
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const catalogType = ctx.scene.state.catalogType || 'my'; // по умолчанию - личный
  ctx.scene.state.catalogType = catalogType; // сохраняем для дальнейшего использования

  const accessories = await loadAccessoriesData(userId, catalogType);

  const title = catalogType === 'my' ? '🔩 Моя фурнитура' : '🌐 Общая фурнитура';
  
  await safeEdit(ctx, title, accessoriesKeyboard(accessories, catalogType, user.isAdmin));
});

const accessoriesKeyboard = (accessories, catalogType, isAdmin) => {
  const buttons = accessories.map(f => Markup.button.callback(`${f.name} - ${f.price} сом`, `edit_accessory_${f.id}`));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  // Кнопки управления доступны только в личном каталоге, или для админа в любом каталоге
  if (catalogType === 'my' || isAdmin) {
    const managementButtons = [];
    managementButtons.push(Markup.button.callback('➕ Добавить', 'add_accessory'));
    if (catalogType === 'my') {
      managementButtons.push(Markup.button.callback('🔄 Сбросить', 'reset_accessories'));
    }
    rows.push(managementButtons);
  }

  rows.push([
    Markup.button.callback('🔙 Назад', 'back_to_materials_menu')
  ]);
  
  return Markup.inlineKeyboard(rows);
};

accessoriesScene.action('back_to_materials_menu', (ctx) => {
  ctx.scene.enter('materialsScene');
});

// Добавление фурнитуры
accessoriesScene.action('add_accessory', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите название и цену фурнитуры в формате: "Название 100"',
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForAccessory = true;
});

// Редактирование фурнитуры
accessoriesScene.action(/^edit_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  const accessories = await loadAccessoriesData(userId, catalogType);
  const accessory = accessories.find(a => a.id === accessoryId);
  
  if (accessory) {
    const user = await findUser(userId);
    await ctx.answerCbQuery();
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
      editAccessoryKeyboard(accessory, catalogType, user.isAdmin)
    );
  } else {
    logger.warn(`Фурнитура с ID ${accessoryId} не найдена для редактирования.`);
    await ctx.answerCbQuery('Фурнитура не найдена. Попробуйте снова.');
    const user = await findUser(userId);
    await safeEdit(ctx, 'Фурнитура не найдена...', accessoriesKeyboard(await loadAccessoriesData(userId, catalogType), catalogType, user.isAdmin));
  }
});

const editAccessoryKeyboard = (accessory, catalogType, isAdmin) => {
  const rows = [];
  if (catalogType === 'my' || isAdmin) {
    rows.push([
      Markup.button.callback('✏️ Название', `change_name_${accessory.id}`),
      Markup.button.callback('💵 Цена', `change_price_${accessory.id}`)
    ]);
    rows.push([Markup.button.callback('❌ Удалить', `delete_accessory_${accessory.id}`)]);
  }
  rows.push([Markup.button.callback('🔙 Назад', 'back_to_accessories_list')]);
  return Markup.inlineKeyboard(rows);
};

// Обработчики изменений
accessoriesScene.action(/^change_(name|price)_(\d+)$/, async (ctx) => {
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

accessoriesScene.action(/^delete_accessory_(\d+)$/, async (ctx) => {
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
accessoriesScene.on('text', async (ctx) => {
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const catalogType = ctx.scene.state.catalogType;
  
  if (ctx.scene.state.waitingForAccessory) {
    const [name, priceStr] = ctx.message.text.split(' ');
    const price = parseFloat(priceStr);

    if (!name || isNaN(price) || price <= 0) {
      await ctx.deleteMessage();
      const newMsg = await safeEdit(ctx, '⚠️ Неверный формат. Введите название и цену (например: "Фурнитура_А 50.25"). Цена должна быть числом больше нуля.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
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
      await showAccessoryList(ctx);
      ctx.scene.state.waitingForAccessory = false;
    } else {
      const newMsg = await safeEdit(ctx, 'Ошибка при добавлении фурнитуры. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }

  }
  else if (ctx.scene.state.editing) {
    const { accessoryId, field } = ctx.scene.state.editing;
    let accessories = await loadAccessoriesData(userId, catalogType); // Передаем userId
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
          const newMsg = await safeEdit(ctx, '⚠️ Цена должна быть числом больше нуля.', keyboards.backAndMainMenuKeyboard());
          ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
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
        await showAccessoryList(ctx);
        ctx.scene.state.editing = null;
      } else {
        const newMsg = await safeEdit(ctx, 'Ошибка при обновлении фурнитуры. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      }
    } else {
      logger.warn(`Фурнитура с ID ${accessoryId} не найдена для редактирования.`);
      await ctx.deleteMessage();
      await safeEdit(ctx, 'Фурнитура не найдена. Попробуйте снова.', accessoriesKeyboard(await loadAccessoriesData(userId, catalogType), catalogType, user.isAdmin));
      ctx.scene.state.editing = null;
    }
  }
  else {
    await ctx.deleteMessage();
    const newMsg = await safeEdit(ctx, 'Пожалуйста, используйте кнопки или введите запрашиваемую информацию.', keyboards.backAndMainMenuKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
  }
});

// Новая кнопка: Сброс цен на фурнитуру
accessoriesScene.action('reset_accessories', async (ctx) => {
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
accessoriesScene.action('back_action', async (ctx) => {
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  if (ctx.scene.state.waitingForAccessory || ctx.scene.state.editing) {
    // Если в режиме добавления или редактирования, вернуться к главному меню фурнитуры
    await safeEdit(
      ctx,
      '🔩 Управление фурнитурой:',
      accessoriesKeyboard(await loadAccessoriesData(userId))
    );
    ctx.scene.state.waitingForAccessory = false;
    ctx.scene.state.editing = null; // Выходим из режима редактирования
  } else {
    // В любом другом случае возвращаемся в главное меню
    await ctx.scene.leave();
    const user = await findUser(userId);
    const isAdmin = user && user.isAdmin;
    await safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = ctx.scene.state.mainMessage;
  }
});

// Навигация (exit_to_menu переименовано в to_menu для унификации)
accessoriesScene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.leave();
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;
  await safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(isAdmin));
  ctx.session.mainMessage = ctx.scene.state.mainMessage;
});

// Обработчик для кнопки "Назад" из меню редактирования фурнитуры
accessoriesScene.action('back_to_accessories', async (ctx) => {
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  await safeEdit(
    ctx,
    '🔩 Управление фурнитурой:',
    accessoriesKeyboard(await loadAccessoriesData(userId))
  );
  ctx.scene.state.editing = null; // Сбрасываем состояние редактирования
});

async function showAccessoryList(ctx) {
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const catalogType = ctx.scene.state.catalogType || 'my';
  const accessories = await loadAccessoriesData(userId, catalogType);
  const title = catalogType === 'my' ? '🔩 Моя фурнитура' : '🌐 Общая фурнитура';
  
  await safeEdit(ctx, title, accessoriesKeyboard(accessories, catalogType, user.isAdmin));
}

accessoriesScene.enter(showAccessoryList);

module.exports = { accessoriesScene };