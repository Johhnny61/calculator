const { Scenes, Markup } = require('telegraf');
const { findUser, addUser, deleteUser, findAllUsers, updateUserApproval } = require('../utils/userManagement');
const keyboards = require('../keyboards/keyboards');
const logger = require('../utils/logger');
const { setUsdToKgsRate, safeEdit } = require('../utils/helpers');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);

// Helper function to escape characters for Telegram's MarkdownV2
const escapeMarkdown = (text) => {
    if (typeof text !== 'string') return text;
    // For MarkdownV1 (non-V2), we mainly need to escape _, *, `, [
    // But for usernames, the underscore is the most common problem.
    // Let's escape the most common problematic characters for general Markdown.
    const charsToEscape = ['_', '*', '`', '[', ']', '(', ')', '~', '>', '#', '+', '-', '=', '|', '{', '}', '.', '!'];
    let newText = '';
    for (const char of text) {
        if (charsToEscape.includes(char)) {
            newText += '\\' + char;
        } else {
            newText += char;
        }
    }
    return newText;
};

const adminScene = new Scenes.BaseScene('adminScene');

// Клавиатура админ-меню
const getAdminMenuKeyboard = () => Markup.inlineKeyboard([
  [{ text: '👥 Просмотреть пользователей', callback_data: 'view_users' }],
  [{ text: '➕ Добавить пользователя', callback_data: 'add_new_user' }],
  [{ text: '💵 Установить курс USD', callback_data: 'set_usd_rate' }],
  [{ text: '📢 Рассылка', callback_data: 'broadcast_message' }],
  [{ text: '🔙 В главное меню', callback_data: 'to_menu' }]
]);

adminScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered adminScene`);
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в adminScene:', e);
    }
  }
  await safeEdit(ctx, '🛠️ Админ панель:', getAdminMenuKeyboard());
});

adminScene.action('view_users', async (ctx) => {
    logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) view_users`);
    await ctx.answerCbQuery();
    const users = await findAllUsers();
    let userListText = `👥 *Список пользователей:*\n`;

    if (users.length === 0) {
        userListText += 'Нет зарегистрированных пользователей.';
    } else {
        // Используем MarkdownV2, так как он более предсказуем с экранированием
        users.forEach(user => {
            const name = escapeMarkdown(user.name || 'N/A');
            const username = escapeMarkdown(user.telegram_username || 'N/A');
            const phone = escapeMarkdown(user.phoneNumber || 'N/A');
            const source = escapeMarkdown(user.source || 'N/A');
            const status = user.isApproved ? '✅ Одобрен' : '⏳ Ожидает';

            userListText += `\n*ID:* \`${user.id}\`\n*Имя:* ${name}\n*Username:* @${username}\n*Телефон:* ${phone}\n*Тип:* ${source}\n*Статус:* ${status}\n`;
        });
    }

    const userButtons = users.flatMap(user => [
        [
            Markup.button.callback(`Изменить тип ${user.id}`, `edit_type_${user.id}`),
            Markup.button.callback(`Удалить ${user.id}`, `delete_user_${user.id}`)
        ]
    ]);

    await safeEdit(
        ctx,
        userListText,
        {
            parse_mode: 'MarkdownV2',
            reply_markup: Markup.inlineKeyboard([
                ...userButtons,
                [Markup.button.callback('⬅️ Назад', 'back_action')]
            ]).reply_markup
        }
    );
});

adminScene.action('add_new_user', async (ctx) => {
  logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) add_new_user`);
  await ctx.answerCbQuery();
  await safeEdit(ctx, '✏️ Введите ID Telegram пользователя:', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForNewUserId = true;
});

adminScene.action(/^edit_type_(.+)$/, async (ctx) => {
  const userIdToEdit = parseInt(ctx.match[1]);
  logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) initiated edit_type for user ${userIdToEdit}`);
  await ctx.answerCbQuery();
  ctx.scene.state.editingUserId = userIdToEdit;
  await safeEdit(ctx, `Введите новый тип для пользователя ${userIdToEdit} (например: fabric, customer, supplier):`, keyboards.getBackKeyboard());
  ctx.scene.state.waitingForType = true;
});

adminScene.action('set_usd_rate', async (ctx) => {
  logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) set_usd_rate`);
  await ctx.answerCbQuery();
  await safeEdit(ctx, '💰 Введите актуальный курс USD к KGS (например: 89.50):', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForUsdRate = true;
});

adminScene.action('broadcast_message', async (ctx) => {
  logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) broadcast_message`);
  await ctx.answerCbQuery();
  await safeEdit(ctx, 'Отправьте сообщение для рассылки (текст, фото и т.д.).', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForBroadcastMessage = true;
});

adminScene.action(/^delete_user_(.+)$/, async (ctx) => {
  const userIdToDelete = parseInt(ctx.match[1]);
  logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) initiated delete_user for user ${userIdToDelete}`);
  await ctx.answerCbQuery();
  const success = await deleteUser(userIdToDelete);
  await safeEdit(ctx, success ? `Пользователь ${userIdToDelete} успешно удален.` : `Ошибка при удалении пользователя ${userIdToDelete}.`, getAdminMenuKeyboard());
});

adminScene.on('message', async (ctx) => {
  // 1. Обработка рассылки
  if (ctx.scene.state.waitingForBroadcastMessage) {
    ctx.scene.state.waitingForBroadcastMessage = false;
    const { findAllApprovedUsers } = require('../utils/userManagement');
    const userIds = await findAllApprovedUsers();
    logger.info(`Admin Action: User @${ctx.from.username} (${ctx.from.id}) starts broadcast to ${userIds.length} users.`);

    if (!userIds || userIds.length === 0) {
      await safeEdit(ctx, 'Нет одобренных пользователей (кроме админов) для рассылки.', getAdminMenuKeyboard());
      return;
    }

    await safeEdit(ctx, `Начинаю рассылку для ${userIds.length} пользователей...`, getAdminMenuKeyboard());

    let successCount = 0, errorCount = 0;
    for (const userId of userIds) {
      try {
        await ctx.telegram.copyMessage(userId, ctx.chat.id, ctx.message.message_id);
        successCount++;
        await new Promise(resolve => setTimeout(resolve, 100));
      } catch (error) {
        errorCount++;
        logger.error(`Ошибка при отправке сообщения пользователю ${userId}:`, error.description);
      }
    }
    
    await ctx.reply(`📢 Рассылка завершена!\n\n✅ Успешно: ${successCount}\n❌ Ошибок: ${errorCount}`);
    await safeEdit(ctx, '🛠️ Админ панель:', getAdminMenuKeyboard());
    return;
  }

  // 2. Обработка текстового ввода
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try { await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId); } catch (e) { /* ignore */ }
    ctx.scene.state.lastValidationErrorMessageId = undefined;
  }

  if (!ctx.message || !ctx.message.text) {
    await ctx.deleteMessage().catch(() => {});
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или отправьте текстовое сообщение.', keyboards.getBackKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    return;
  }
  const text = ctx.message.text.trim();

  // Логика изменения типа пользователя (бывшая роль)
  if (ctx.scene.state.waitingForType && ctx.scene.state.editingUserId) {
    const newType = text.toLowerCase();
    const userId = ctx.scene.state.editingUserId;
    logger.info(`Admin Input: User @${ctx.from.username} (${ctx.from.id}) is changing type for user ${userId} to "${newType}"`);
    
    // Используем updateUserApproval, так как она уже обновляет source
    const success = await updateUserApproval(userId, true, newType, ctx.from.id);

    if (success) {
        await ctx.deleteMessage();
        await safeEdit(ctx, `Тип пользователя ${userId} успешно изменен на ${newType}.`, getAdminMenuKeyboard());
        try {
            await ctx.telegram.sendMessage(userId, `🎉 Ваш тип доступа изменен на *${escapeMarkdown(newType)}*\\.`, { parse_mode: 'MarkdownV2' });
        } catch (e) {
            logger.warn(`Не удалось уведомить пользователя ${userId} об изменении типа:`, e);
        }
    } else {
        await ctx.deleteMessage();
        const errorMsg = await ctx.reply('Ошибка при изменении типа пользователя.', keyboards.getBackKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
    ctx.scene.state.editingUserId = undefined;
    ctx.scene.state.waitingForType = false;
  } 
  // Другие текстовые обработчики (добавление юзера, курс и т.д.)
  else if (ctx.scene.state.waitingForNewUserId) {
    const newUserId = parseInt(text);
    logger.info(`Admin Input: User @${ctx.from.username} (${ctx.from.id}) entered new user ID: ${text}`);
    if (isNaN(newUserId) || newUserId <= 0) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('⚠️ Неверный формат ID.', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
      return;
    }
    ctx.scene.state.newUserId = newUserId;
    await safeEdit(ctx, `Введите имя (или username) для ID ${newUserId}:`, keyboards.getBackKeyboard());
    ctx.scene.state.waitingForNewUserId = false;
    ctx.scene.state.waitingForNewUserName = true;
  }
  else if (ctx.scene.state.waitingForNewUserName) {
    const name = text;
    const newUserId = ctx.scene.state.newUserId;
    logger.info(`Admin Input: User @${ctx.from.username} (${ctx.from.id}) entered new user name: "${name}" for ID ${newUserId}`);

    if (!newUserId) {
        await ctx.deleteMessage();
        await safeEdit(ctx, 'Произошла ошибка состояния. Пожалуйста, начните заново.', getAdminMenuKeyboard());
        ctx.scene.state.waitingForNewUserName = false;
        return;
    }
    
    const addedUser = await addUser({
        id: newUserId,
        name: name,
        added_by_admin_id: ctx.from.id,
        is_approved: true // Сразу одобряем пользователя, добавленного админом
    });
    await ctx.deleteMessage();

    if (addedUser) {
        await safeEdit(ctx, `✅ Пользователь "${name}" (ID: ${newUserId}) успешно добавлен и одобрен.\n\nПри необходимости вы можете изменить его тип в списке пользователей.`, getAdminMenuKeyboard());
    } else {
        await safeEdit(ctx, `❌ Ошибка при добавлении пользователя. Возможно, он уже существует или заблокировал бота.`, getAdminMenuKeyboard());
    }

    ctx.scene.state.waitingForNewUserName = false;
    ctx.scene.state.newUserId = undefined;
  }
  else if (ctx.scene.state.waitingForUsdRate) {
    const rate = parseFloat(text.replace(',', '.'));
    logger.info(`Admin Input: User @${ctx.from.username} (${ctx.from.id}) entered new USD rate: ${text}`);
    if (isNaN(rate) || rate <= 0) {
        await ctx.deleteMessage();
        const errorMsg = await ctx.reply('⚠️ Неверный формат курса.', keyboards.getBackKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
        return;
    }
    const success = await setUsdToKgsRate(rate);
    await ctx.deleteMessage();
    await safeEdit(ctx, success ? `✅ Курс USD установлен: ${rate}.` : 'Ошибка при установке курса.', getAdminMenuKeyboard());
    ctx.scene.state.waitingForUsdRate = false;
  }
  else {
    // Если ни одно из состояний не активно
    await ctx.deleteMessage();
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки.', keyboards.getBackKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});


adminScene.action('back_action', async (ctx) => {
  logger.info(`Клик "Назад": Пользователь @${ctx.from.username} (${ctx.from.id}) в adminScene. Сброс состояний.`);
  await ctx.answerCbQuery();
  // Сбрасываем все состояния ожидания
  ctx.scene.state.waitingForType = false;
  ctx.scene.state.waitingForNewUserId = false;
  ctx.scene.state.waitingForNewUserName = false;
  ctx.scene.state.waitingForUsdRate = false;
  ctx.scene.state.waitingForBroadcastMessage = false;
  ctx.scene.state.editingUserId = undefined;

  await safeEdit(ctx, '🛠️ Админ панель:', getAdminMenuKeyboard());
});

adminScene.action('to_menu', async (ctx) => {
  logger.info(`Клик "В главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из adminScene`);
  await ctx.answerCbQuery();
  await ctx.scene.leave();
  // safeEdit из хелперов сам позаботится о сообщении
});

adminScene.leave(async (ctx) => {
    const user = await findUser(ctx.from.id);
    await safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user && user.isAdmin));
});

module.exports = { adminScene }; 