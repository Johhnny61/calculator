const { Scenes, Markup } = require('telegraf');
const { findUser, addUser, deleteUser, findAllUsers } = require('../utils/userManagement');
const keyboards = require('../keyboards/keyboards');
const logger = require('../utils/logger');
const { setUsdToKgsRate } = require('../utils/helpers');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const adminScene = new Scenes.BaseScene('adminScene');

// Универсальная функция безопасного редактирования сообщения
async function safeEdit(ctx, text, extra) {
  const messageToEdit = ctx.scene.state.mainMessage;

  if (messageToEdit && typeof messageToEdit === 'object' && 'message_id' in messageToEdit) {
    try {
      await ctx.telegram.editMessageText(
        ctx.chat.id,
        messageToEdit.message_id,
        undefined,
        text,
        extra
      );
    } catch (e) {
      logger.error('Не удалось отредактировать существующее сообщение в adminScene, отправляю новое:', e);
      const newMsg = await ctx.reply(text, extra);
      ctx.scene.state.mainMessage = newMsg;
    }
  } else {
    logger.warn('Не найдено действительное mainMessage в adminScene, отправляю новое сообщение.');
    const newMsg = await ctx.reply(text, extra);
    ctx.scene.state.mainMessage = newMsg;
  }
}

// Клавиатура админ-меню
const getAdminMenuKeyboard = () => Markup.inlineKeyboard([
  [{ text: '👥 Просмотреть пользователей', callback_data: 'view_users' }],
  [{ text: '➕ Добавить пользователя', callback_data: 'add_new_user' }],
  [{ text: '💵 Установить курс USD', callback_data: 'set_usd_rate' }],
  [{ text: '📢 Рассылка', callback_data: 'broadcast_message' }],
  [{ text: '🔙 В главное меню', callback_data: 'to_menu' }]
]);

adminScene.enter(async (ctx) => {
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в adminScene:', e);
    }
  }

  const msg = await ctx.reply(
    '🛠️ Админ панель:',
    getAdminMenuKeyboard()
  );
  ctx.scene.state.mainMessage = msg;
});

adminScene.action('view_users', async (ctx) => {
  await ctx.answerCbQuery();
  const users = await findAllUsers();
  let userListText = `👥 *Список пользователей:*\n`;
  if (users.length === 0) {
    userListText += 'Нет зарегистрированных пользователей.';
  } else {
    users.forEach(user => {
      userListText += `\n*ID:* ${user.id}\n*Имя:* ${user.name || user.telegram_username || 'N/A'}\n*Телефон:* ${user.phoneNumber || 'N/A'}\n*Откуда:* ${user.source || 'N/A'}\n*Роль:* ${user.role || (user.isApproved ? 'approved user' : 'guest')}\n*Статус:* ${user.isApproved ? 'Одобрен' : 'Ожидает'}\n*Добавлен:* ${user.addedBy ? user.addedBy : 'N/A'}\n`;
    });
  }
  
  await safeEdit(
    ctx,
    userListText,
    Markup.inlineKeyboard([
      ...users.map(user => [
        Markup.button.callback(`Изменить роль ${user.id}`, `edit_role_${user.id}`),
        Markup.button.callback(`Удалить ${user.id}`, `delete_user_${user.id}`)
      ]),
      [Markup.button.callback('⬅️ Назад', 'back_action')]
    ])
  );
});

adminScene.action('add_new_user', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите ID Telegram пользователя, которого хотите добавить: ',
    keyboards.getBackKeyboard()
  );
  ctx.scene.state.waitingForNewUserId = true;
});

adminScene.action(/^edit_role_(.+)$/, async (ctx) => {
  const userIdToEdit = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  ctx.scene.state.editingUserId = userIdToEdit;
  await safeEdit(
    ctx,
    `Введите новую роль для пользователя ${userIdToEdit} (guest, fabric, customer, supplier, admin):`,
    keyboards.getBackKeyboard()
  );
  ctx.scene.state.waitingForRole = true;
});

adminScene.action('set_usd_rate', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '💰 Введите актуальный курс USD к KGS (например: 89.50):',
    keyboards.getBackKeyboard()
  );
  ctx.scene.state.waitingForUsdRate = true;
});

adminScene.action('broadcast_message', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    'Отправьте сообщение, которое хотите разослать всем пользователям (текст, фото, видео и т.д.).',
    keyboards.getBackKeyboard()
  );
  ctx.scene.state.waitingForBroadcastMessage = true;
});

adminScene.action('skip_phone_number', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.newUserPhone = null;
  await safeEdit(
    ctx,
    `Введите источник, откуда пришел пользователь ${ctx.scene.state.newUserName} (необязательно):`,
    keyboards.getBackKeyboard()
  );
  ctx.scene.state.waitingForNewUserPhone = false;
  ctx.scene.state.waitingForNewUserSource = true;
});

adminScene.action(/^delete_user_(.+)$/, async (ctx) => {
  const userIdToDelete = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();

  const success = await deleteUser(userIdToDelete);

  if (success) {
    await safeEdit(
      ctx,
      `Пользователь ${userIdToDelete} успешно удален.`, 
      getAdminMenuKeyboard()
    );
  } else {
    await safeEdit(
      ctx,
      `Ошибка при удалении пользователя ${userIdToDelete} или пользователь не найден.`, 
      getAdminMenuKeyboard()
    );
  }
});

adminScene.on('message', async (ctx) => {
  // 1. Обработка рассылки (должна быть первой и ловить любой тип сообщения)
  if (ctx.scene.state.waitingForBroadcastMessage) {
    ctx.scene.state.waitingForBroadcastMessage = false;

    const { findAllApprovedUsers } = require('../utils/userManagement');
    const userIds = await findAllApprovedUsers();

    if (!userIds || userIds.length === 0) {
      await safeEdit(ctx, 'Нет одобренных пользователей (кроме админов) для рассылки.', getAdminMenuKeyboard());
      return;
    }

    await safeEdit(ctx, `Начинаю рассылку для ${userIds.length} пользователей...`, getAdminMenuKeyboard());

    let successCount = 0;
    let errorCount = 0;

    for (const userId of userIds) {
      try {
        await ctx.telegram.copyMessage(userId, ctx.chat.id, ctx.message.message_id);
        successCount++;
        await new Promise(resolve => setTimeout(resolve, 100)); // Задержка
      } catch (error) {
        errorCount++;
        logger.error(`Ошибка при отправке сообщения пользователю ${userId}:`, error.description);
      }
    }
    
    await ctx.reply(`📢 Рассылка завершена!\n\n✅ Успешно: ${successCount}\n❌ Ошибок: ${errorCount}`);
    
    // Возвращаем главное меню админки
    const newMsg = await ctx.reply('🛠️ Админ панель:', getAdminMenuKeyboard());
    ctx.scene.state.mainMessage = newMsg;
    return;
  }

  // 2. Обработка остального (преимущественно текстового) ввода
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в adminScene:', e);
    }
  }

  // Убедимся, что дальнейшая логика работает только с текстом
  if (!ctx.message || !ctx.message.text) {
    await ctx.deleteMessage().catch(() => {});
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или отправьте текстовое сообщение.', keyboards.getBackKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    return;
  }
  const text = ctx.message.text.trim();

  if (ctx.scene.state.waitingForRole && ctx.scene.state.editingUserId) {
    const newRole = text.toLowerCase();
    const validRoles = ['guest', 'fabric', 'customer', 'supplier', 'admin'];

    if (validRoles.includes(newRole)) {
      const userId = ctx.scene.state.editingUserId;
      const user = await findUser(userId);

      if (user) {
        user.role = newRole;
        user.isApproved = true;
        user.addedBy = ctx.from.id;
        user.isAdmin = (newRole === 'admin');

        await addUser(user);

        await ctx.deleteMessage();
        await safeEdit(
          ctx,
          `Роль пользователя ${userId} успешно изменена на ${newRole}.`,
          getAdminMenuKeyboard()
        );
        try {
          const userToSendNotif = await findUser(userId);
          const isAdminTarget = userToSendNotif && userToSendNotif.isAdmin;

          await ctx.telegram.sendMessage(
            userId,
            `🎉 Ваша роль в боте изменена на *${newRole.charAt(0).toUpperCase() + newRole.slice(1)}*. Теперь вы можете пользоваться всеми функциями.`, 
            { parse_mode: 'Markdown', ...await keyboards.mainMenu(isAdminTarget) }
          );
        } catch (e) {
          logger.warn(`Не удалось уведомить пользователя ${userId} об изменении роли:`, e);
        }
      } else {
        await ctx.deleteMessage();
        const errorMsg = await ctx.reply('Пользователь не найден.', keyboards.getBackKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      }
    } else {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('Некорректная роль. Допустимые роли: guest, fabric, customer, supplier, admin.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.editingUserId = undefined;
    ctx.scene.state.waitingForRole = false;
  } else if (ctx.scene.state.waitingForNewUserId) {
    const newUserId = parseInt(text);

    if (isNaN(newUserId) || newUserId <= 0) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат ID. Введите числовое ID Telegram пользователя.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }

    const existingUser = await findUser(newUserId);
    if (existingUser) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Пользователь с таким ID уже существует.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      ctx.scene.state.waitingForNewUserId = false;
      return; 
    }

    ctx.scene.state.newUserId = newUserId;
    await safeEdit(
      ctx,
      `Введите имя (Telegram username) для пользователя с ID ${newUserId}:`,
      keyboards.getBackKeyboard()
    );
    ctx.scene.state.waitingForNewUserId = false;
    ctx.scene.state.waitingForNewUserName = true;

  } else if (ctx.scene.state.waitingForNewUserName) {
    const newUserName = text;
    ctx.scene.state.newUserName = newUserName;
    await ctx.deleteMessage();
    await safeEdit(
      ctx,
      `Введите номер телефона для пользователя ${newUserName} (необязательно):`,
      keyboards.getBackKeyboard()
    );
    ctx.scene.state.waitingForNewUserName = false;
    ctx.scene.state.waitingForNewUserPhone = true;

  } else if (ctx.scene.state.waitingForNewUserPhone) {
    const newPhoneNumber = text;
    if (!/^[0-9+()\s-]+$/.test(newPhoneNumber)) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат номера телефона. Используйте только цифры, +, (, ), -, пробелы.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }
    ctx.scene.state.newUserPhone = newPhoneNumber;
    await ctx.deleteMessage();
    await safeEdit(
      ctx,
      `Введите источник, откуда пришел пользователь ${ctx.scene.state.newUserName} (необязательно):`,
      keyboards.getBackKeyboard()
    );
    ctx.scene.state.waitingForNewUserPhone = false;
    ctx.scene.state.waitingForNewUserSource = true;

  } else if (ctx.scene.state.waitingForNewUserSource) {
    const newSource = text;
    ctx.scene.state.newUserSource = newSource;
    await ctx.deleteMessage();

    const newUserObj = {
      id: ctx.scene.state.newUserId,
      telegram_username: ctx.scene.state.newUserName,
      phoneNumber: ctx.scene.state.newUserPhone,
      source: ctx.scene.state.newUserSource,
      role: 'guest',
      isApproved: true,
      addedBy: ctx.from.id,
    };

    const addedUser = await addUser(newUserObj);

    if (addedUser) {
      await safeEdit(
        ctx,
        `Пользователь ${newUserObj.telegram_username} (ID: ${newUserObj.id}) успешно добавлен.`, 
        getAdminMenuKeyboard()
      );
      try {
        await ctx.telegram.sendMessage(
          newUserObj.id,
          '🎉 Вы были добавлены в список пользователей и теперь можете пользоваться ботом.', 
          await keyboards.mainMenu(false)
        );
      } catch (e) {
        logger.warn(`Не удалось уведомить нового пользователя ${newUserObj.id}:`, e);
      }
    } else {
      const errorMsg = await ctx.reply('Ошибка при добавлении пользователя. Попробуйте снова.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.waitingForNewUserSource = false;
    ctx.scene.state.newUserId = undefined;
    ctx.scene.state.newUserName = undefined;
    ctx.scene.state.newUserPhone = undefined;
    ctx.scene.state.newUserSource = undefined;

  } else if (ctx.scene.state.waitingForUsdRate) {
    const rate = parseFloat(text.replace(',', '.'));

    if (isNaN(rate) || rate <= 0) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат курса. Введите число больше нуля (например: 89.50).', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }

    const success = await setUsdToKgsRate(rate);
    await ctx.deleteMessage();

    if (success) {
      await safeEdit(
        ctx,
        `✅ Курс USD к KGS успешно установлен: ${rate}.`,
        getAdminMenuKeyboard()
      );
    } else {
      const errorMsg = await ctx.reply('Ошибка при установке курса USD к KGS. Попробуйте снова.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.waitingForUsdRate = false;

  } else {
    // Если ни одно из состояний не активно, сообщаем об ошибке
    await ctx.deleteMessage();
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или введите запрашиваемую информацию.', keyboards.getBackKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

adminScene.action('back_action', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.waitingForNewUserId || ctx.scene.state.waitingForUsdRate) {
    await safeEdit(
      ctx,
      '🛠️ Админ панель:',
      getAdminMenuKeyboard()
    );
    ctx.scene.state.waitingForNewUserId = false;
    ctx.scene.state.waitingForUsdRate = false;
  } else if (ctx.scene.state.waitingForNewUserName) {
    await safeEdit(
      ctx,
      '✏️ Введите ID Telegram пользователя, которого хотите добавить: ',
      keyboards.getBackKeyboard()
    );
    ctx.scene.state.waitingForNewUserName = false;
    ctx.scene.state.waitingForNewUserId = true;
  } else if (ctx.scene.state.waitingForNewUserPhone) {
    await safeEdit(
      ctx,
      `Введите имя (Telegram username) для пользователя с ID ${ctx.scene.state.newUserId}:`,
      keyboards.getBackKeyboard()
    );
    ctx.scene.state.waitingForNewUserPhone = false;
    ctx.scene.state.waitingForNewUserName = true;
  } else if (ctx.scene.state.waitingForNewUserSource) {
    await safeEdit(
      ctx,
      `Введите номер телефона для пользователя ${ctx.scene.state.newUserName} (необязательно):`,
      keyboards.getBackKeyboard()
    );
    ctx.scene.state.waitingForNewUserSource = false;
    ctx.scene.state.waitingForNewUserPhone = true;
  } else if (ctx.scene.state.waitingForRole) {
    const users = await findAllUsers();
    let userListText = `👥 *Список пользователей:*\n`;
    if (users.length === 0) {
      userListText += 'Нет зарегистрированных пользователей.';
    } else {
      users.forEach(user => {
        userListText += `\n*ID:* ${user.id}\n*Имя:* ${user.name || user.telegram_username || 'N/A'}\n*Телефон:* ${user.phoneNumber || 'N/A'}\n*Откуда:* ${user.source || 'N/A'}\n*Роль:* ${user.role || (user.isApproved ? 'approved user' : 'guest')}\n*Статус:* ${user.isApproved ? 'Одобрен' : 'Ожидает'}\n*Добавлен:* ${user.addedBy ? user.addedBy : 'N/A'}\n`;
      });
    }
    await safeEdit(
      ctx,
      userListText,
      Markup.inlineKeyboard([
        ...users.map(user => [
          Markup.button.callback(`Изменить роль ${user.id}`, `edit_role_${user.id}`),
          Markup.button.callback(`Удалить ${user.id}`, `delete_user_${user.id}`)
        ]),
        [Markup.button.callback('⬅️ Назад', 'back_action')]
      ])
    );
    ctx.scene.state.waitingForRole = false;
    ctx.scene.state.editingUserId = undefined;
  } else {
    await ctx.scene.leave();
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const isAdmin = user && user.isAdmin;
    const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = msg;
  }
});

adminScene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      ctx.scene.state.mainMessage = undefined; 
    } catch (e) {
      logger.warn('Не удалось удалить сообщение сцены adminScene при выходе в меню:', e);
    }
  }
  ctx.scene.leave();
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;
  const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
  ctx.session.mainMessage = msg;
});

module.exports = { adminScene }; 