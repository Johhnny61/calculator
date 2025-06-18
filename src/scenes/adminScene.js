const { Scenes, Markup } = require('telegraf');
const { findUser, addUser, deleteUser, findAllUsers } = require('../utils/userManagement');
const keyboards = require('../keyboards/keyboards');
const logger = require('../utils/logger');
const { setUsdToKgsRate } = require('../utils/helpers');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const scene = new Scenes.BaseScene('adminPanel');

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
  [{ text: '🔙 В главное меню', callback_data: 'to_menu' }]
]);

scene.enter(async (ctx) => {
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

scene.action('view_users', async (ctx) => {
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
      [keyboards.backAndMainMenuKeyboard().reply_markup.inline_keyboard[0][0]]
    ])
  );
});

scene.action('add_new_user', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '✏️ Введите ID Telegram пользователя, которого хотите добавить: ',
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForNewUserId = true;
});

scene.action(/^edit_role_(.+)$/, async (ctx) => {
  const userIdToEdit = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  ctx.scene.state.editingUserId = userIdToEdit;
  await safeEdit(
    ctx,
    `Введите новую роль для пользователя ${userIdToEdit} (guest, fabric, customer, supplier, admin):`,
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForRole = true;
});

scene.action('set_usd_rate', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    '💰 Введите актуальный курс USD к KGS (например: 89.50):',
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForUsdRate = true;
});

scene.action('skip_phone_number', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.newUserPhone = null;
  await safeEdit(
    ctx,
    `Введите источник, откуда пришел пользователь ${ctx.scene.state.newUserName} (необязательно):`,
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.waitingForNewUserPhone = false;
  ctx.scene.state.waitingForNewUserSource = true;
});

scene.action(/^delete_user_(.+)$/, async (ctx) => {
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

scene.on('text', async (ctx) => {
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в adminScene:', e);
    }
  }

  if (ctx.scene.state.waitingForRole && ctx.scene.state.editingUserId) {
    const newRole = ctx.message.text.trim().toLowerCase();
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
        const errorMsg = await ctx.reply('Пользователь не найден.', keyboards.backAndMainMenuKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      }
    } else {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('Некорректная роль. Допустимые роли: guest, fabric, customer, supplier, admin.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.editingUserId = undefined;
    ctx.scene.state.waitingForRole = false;
  } else if (ctx.scene.state.waitingForNewUserId) {
    const newUserId = parseInt(ctx.message.text.trim());

    if (isNaN(newUserId) || newUserId <= 0) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат ID. Введите числовое ID Telegram пользователя.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }

    const existingUser = await findUser(newUserId);
    if (existingUser) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Пользователь с таким ID уже существует.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      ctx.scene.state.waitingForNewUserId = false;
      return; 
    }

    ctx.scene.state.newUserId = newUserId;
    await safeEdit(
      ctx,
      `Введите имя (Telegram username) для пользователя с ID ${newUserId}:`,
      keyboards.backAndMainMenuKeyboard()
    );
    ctx.scene.state.waitingForNewUserId = false;
    ctx.scene.state.waitingForNewUserName = true;

  } else if (ctx.scene.state.waitingForNewUserName) {
    const newUserName = ctx.message.text.trim();
    ctx.scene.state.newUserName = newUserName;
    await ctx.deleteMessage();
    await safeEdit(
      ctx,
      `Введите номер телефона для пользователя ${newUserName} (необязательно):`,
      keyboards.backAndMainMenuKeyboard()
    );
    ctx.scene.state.waitingForNewUserName = false;
    ctx.scene.state.waitingForNewUserPhone = true;

  } else if (ctx.scene.state.waitingForNewUserPhone) {
    const newPhoneNumber = ctx.message.text.trim();
    if (!/^[0-9+()\s-]+$/.test(newPhoneNumber)) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат номера телефона. Используйте только цифры, +, (, ), -, пробелы.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }
    ctx.scene.state.newUserPhone = newPhoneNumber;
    await ctx.deleteMessage();
    await safeEdit(
      ctx,
      `Введите источник, откуда пришел пользователь ${ctx.scene.state.newUserName} (необязательно):`,
      keyboards.backAndMainMenuKeyboard()
    );
    ctx.scene.state.waitingForNewUserPhone = false;
    ctx.scene.state.waitingForNewUserSource = true;

  } else if (ctx.scene.state.waitingForNewUserSource) {
    const newSource = ctx.message.text.trim();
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
      const errorMsg = await ctx.reply('Ошибка при добавлении пользователя. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.waitingForNewUserSource = false;
    ctx.scene.state.newUserId = undefined;
    ctx.scene.state.newUserName = undefined;
    ctx.scene.state.newUserPhone = undefined;
    ctx.scene.state.newUserSource = undefined;

  } else if (ctx.scene.state.waitingForUsdRate) {
    const rate = parseFloat(ctx.message.text.trim().replace(',', '.'));

    if (isNaN(rate) || rate <= 0) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат курса. Введите число больше нуля (например: 89.50).', keyboards.backAndMainMenuKeyboard());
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
      const errorMsg = await ctx.reply('Ошибка при установке курса USD к KGS. Попробуйте снова.', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.waitingForUsdRate = false;

  } else {
    await ctx.deleteMessage();
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или введите запрашиваемую информацию.', keyboards.backAndMainMenuKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

scene.action('back_action', async (ctx) => {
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
      keyboards.backAndMainMenuKeyboard()
    );
    ctx.scene.state.waitingForNewUserName = false;
    ctx.scene.state.waitingForNewUserId = true;
  } else if (ctx.scene.state.waitingForNewUserPhone) {
    await safeEdit(
      ctx,
      `Введите имя (Telegram username) для пользователя с ID ${ctx.scene.state.newUserId}:`,
      keyboards.backAndMainMenuKeyboard()
    );
    ctx.scene.state.waitingForNewUserPhone = false;
    ctx.scene.state.waitingForNewUserName = true;
  } else if (ctx.scene.state.waitingForNewUserSource) {
    await safeEdit(
      ctx,
      `Введите номер телефона для пользователя ${ctx.scene.state.newUserName} (необязательно):`,
      keyboards.backAndMainMenuKeyboard()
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
        [keyboards.backAndMainMenuKeyboard().reply_markup.inline_keyboard[0][0]]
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

scene.action('to_menu', async (ctx) => {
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

module.exports = scene; 