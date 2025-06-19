require('dotenv').config();
const { Telegraf, Scenes, session, Markup } = require('telegraf');
const calculatorScene = require('./src/scenes/calculatorScene');
const fabricsScene = require('./src/scenes/fabricsScene');
const accessoriesScene = require('./src/scenes/accessoriesScene');
const requestAccessScene = require('./src/scenes/requestAccessScene');
const adminScene = require('./src/scenes/adminScene');
const profileScene = require('./src/scenes/profileScene');
const materialsScene = require('./src/scenes/materialsScene');
const supportScene = require('./src/scenes/supportScene');
const { findUser, addUser } = require('./src/utils/userManagement');
const keyboards = require('./src/keyboards/keyboards');
const logger = require('./src/utils/logger');
const { query } = require('./src/db');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);
logger.info('Загруженный ADMIN_ID:', ADMIN_ID);

const bot = new Telegraf(process.env.BOT_TOKEN);
const stage = new Scenes.Stage([
  requestAccessScene,
  fabricsScene,
  accessoriesScene,
  adminScene,
  calculatorScene,
  profileScene,
  materialsScene,
  supportScene
]);

bot.use(session());
bot.use(stage.middleware());

// Глобальный middleware для контроля доступа
bot.use(async (ctx, next) => {
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;

  // Разрешаем команду /start всегда
  if (ctx.message && ctx.message.text === '/start') {
    return next();
  }

  // Разрешаем действия, связанные с запросом доступа, всегда (одобрение/отклонение теперь в adminScene)
  if (ctx.callbackQuery && ctx.callbackQuery.data === 'request_access') {
    return next();
  }

  // Если пользователь не найден или не одобрен, ограничиваем доступ
  if (!user || !user.isApproved) {
    const accessDeniedMessageText = '👋 Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.';
    const accessDeniedKeyboard = Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]]);

    if (ctx.callbackQuery) {
      // Для callback-запросов от кнопок главного меню или других
      if ([ 'go_calc', 'fabrics_manage', 'accessories_manage', 'menu_profile', 'admin_panel', 'exit_to_menu' ].includes(ctx.callbackQuery.data)) {
        await ctx.answerCbQuery('У вас нет доступа к этой функции. Пожалуйста, запросите доступ.');
      } else {
        await ctx.answerCbQuery('У вас нет доступа к этой функции. Пожалуйста, запросите доступ.');
      }

      // Пытаемся отредактировать предыдущее сообщение вместо отправки нового
      if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
        try {
          await ctx.telegram.editMessageText(
            ctx.chat.id,
            ctx.session.mainMessage.message_id,
            undefined, // inline_message_id
            accessDeniedMessageText,
            { reply_markup: accessDeniedKeyboard.reply_markup }
          );
        } catch (e) {
          logger.warn('Не удалось отредактировать сообщение о доступе в middleware (callback), отправляю новое:', e);
          const guestMessage = await ctx.reply(accessDeniedMessageText, accessDeniedKeyboard);
          ctx.session.mainMessage = guestMessage;
        }
      } else {
        const guestMessage = await ctx.reply(accessDeniedMessageText, accessDeniedKeyboard);
        ctx.session.mainMessage = guestMessage;
      }
      return;
    }
    // Для текстового ввода
    if (ctx.message) {
      if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
        try {
          await ctx.telegram.editMessageText(
            ctx.chat.id,
            ctx.session.mainMessage.message_id,
            undefined, // inline_message_id
            accessDeniedMessageText,
            { reply_markup: accessDeniedKeyboard.reply_markup }
          );
        } catch (e) {
          logger.warn('Не удалось отредактировать сообщение о доступе при текстовом вводе в middleware, отправляю новое:', e);
          const guestMessage = await ctx.reply(accessDeniedMessageText, accessDeniedKeyboard);
          ctx.session.mainMessage = guestMessage;
        }
      } else {
        const guestMessage = await ctx.reply(accessDeniedMessageText, accessDeniedKeyboard);
        ctx.session.mainMessage = guestMessage;
      }
      return;
    }
  }

  // Для одобренных пользователей (или админа), продолжаем выполнение
  ctx.state.isAdmin = isAdmin;
  next();
});

// Главное меню
bot.start(async (ctx) => {
  const userId = ctx.from.id;
  let user = await findUser(userId);

  // Удаляем предыдущее сообщение главного меню, если оно существует
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined; // Очищаем ссылку
    } catch (e) {
      logger.warn('Не удалось удалить предыдущее главное сообщение в bot.start:', e);
    }
  }

  if (!user) {
    // Новый пользователь, добавляем с начальными данными
    user = {
      id: userId,
      telegram_username: ctx.from.username || null,
      name: ctx.from.first_name || null,
      phoneNumber: null,
      source: null,
      addedBy: null,
      isAdmin: false,
      isApproved: false
    };
    await addUser(user);
    logger.info(`Новый пользователь ${userId} добавлен.`);

    const guestMessage = await ctx.reply(
      '👋 Привет! Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.',
      Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]])
    );
    ctx.session.mainMessage = guestMessage;
  } else if (!user.isApproved) {
    const guestMessage = await ctx.reply(
      '👋 Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.',
      Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]])
    );
    ctx.session.mainMessage = guestMessage;
  } else {
    // Существующий и одобренный пользователь
    const isAdmin = user.isAdmin;
    const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = msg;
  }
});

// Обработчики меню
bot.action('go_calc', (ctx) => ctx.scene.enter('calculator'));

bot.action('fabrics_manage', async (ctx) => {
  const user = await findUser(ctx.from.id);
  if (user && user.isApproved) {
    await ctx.answerCbQuery();
    if (ctx.session.mainMessage) {
      try {
        const editedMsg = await ctx.telegram.editMessageText(
          ctx.chat.id,
          ctx.session.mainMessage.message_id,
          undefined,
          '📦 Управление тканями:',
          { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } }
        );
        ctx.scene.enter('fabricsManager', { mainMessage: editedMsg });
      } catch (e) {
        logger.warn('Не удалось отредактировать сообщение главного меню для тканей, отправляю новое:', e);
        const newMsg = await ctx.reply('📦 Управление тканями:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
        ctx.scene.enter('fabricsManager', { mainMessage: newMsg });
      }
    } else {
      const newMsg = await ctx.reply('📦 Управление тканями:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
      logger.info('index.js: Передача newMsg в accessoriesManager (mainMessage не найдено):', newMsg);
      ctx.scene.enter('fabricsManager', { mainMessage: newMsg });
    }
  } else {
    await ctx.answerCbQuery('У вас нет доступа к этой функции.');
  }
});

bot.action('accessories_manage', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.session.mainMessage) {
    try {
      const editedMsg = await ctx.telegram.editMessageText(
        ctx.chat.id,
        ctx.session.mainMessage.message_id,
        undefined,
        '🔩 Управление фурнитурой:',
        { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } }
      );
      ctx.scene.enter('accessoriesManager', { mainMessage: editedMsg });
    } catch (e) {
      logger.warn('Не удалось отредактировать сообщение главного меню для фурнитуры, отправляю новое:', e);
      const newMsg = await ctx.reply('🔩 Управление фурнитурой:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
      ctx.scene.enter('accessoriesManager', { mainMessage: newMsg });
    }
  } else {
    const newMsg = await ctx.reply('🔩 Управление фурнитурой:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
    logger.info('index.js: Передача newMsg в accessoriesManager (mainMessage не найдено):', newMsg);
    ctx.scene.enter('accessoriesManager', { mainMessage: newMsg });
  }
});

bot.action('menu_profile', (ctx) => ctx.answerCbQuery('👤 Профиль в разработке'));

bot.action('request_access', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение главного меню при запросе доступа:', e);
    }
  }
  ctx.scene.enter('requestAccess', { ADMIN_ID: ADMIN_ID });
});

bot.action('admin_panel', async (ctx) => {
  await ctx.answerCbQuery();
  // Очистка предыдущего сообщения главного меню
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить главное сообщение при входе в админ-панель:', e);
    }
  }
  ctx.scene.enter('adminPanel');
});

bot.action('profile', (ctx) => ctx.scene.enter('profile'));

// Обработчики для кнопок одобрения/отклонения администратором (перенесены из requestAccessScene)
bot.action(/^approve_(fabric|customer|supplier)_(\d+)$/, async (ctx) => {
  // Проверяем, что действие выполняет администратор
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('У вас нет прав для выполнения этого действия.');
  }

  const type = ctx.match[1]; // 'fabric', 'customer', 'supplier'
  const userIdToApprove = parseInt(ctx.match[2]);
  const adminId = ctx.from.id;
  await ctx.answerCbQuery();

  let approvalType = '';
  // let isAdminFlag = false; // Это переменная больше не нужна

  switch (type) {
    case 'fabric':
      approvalType = 'Фабрика';
      break;
    case 'customer':
      approvalType = 'Заказчик';
      break;
    case 'supplier':
      approvalType = 'Поставщик';
      break;
  }

  try {
    const userManagement = require('./src/utils/userManagement'); // Локальный импорт
    const success = await userManagement.updateUserApproval(
      userIdToApprove,
      true,
      approvalType,
      adminId
    );

    if (success) {
      await ctx.editMessageText(
        `✅ Заявка пользователя ${userIdToApprove} одобрена как *${approvalType}*.`,
        { parse_mode: 'Markdown' }
      );
      await ctx.telegram.sendMessage(userIdToApprove, `🎉 Ваша заявка одобрена! Теперь вы можете использовать бота как *${approvalType}*.`);
      // Отправляем главное меню одобренному пользователю
      const approvedUser = await userManagement.findUser(userIdToApprove); // Используем userManagement
      const isAdminApprovedUser = approvedUser && approvedUser.isAdmin;
      await ctx.telegram.sendMessage(userIdToApprove, 'Добро пожаловать!', await keyboards.mainMenu(isAdminApprovedUser));
    } else {
      await ctx.reply(`❌ Произошла ошибка при одобрении заявки пользователя ${userIdToApprove}.`);
    }
  } catch (error) {
    logger.error(`Ошибка при обработке одобрения заявки (${type}) для пользователя ${userIdToApprove}:`, error);
    await ctx.reply(`Произошла внутренняя ошибка при одобрении заявки пользователя ${userIdToApprove}.`);
  }
});

bot.action(/^deny_(\d+)$/, async (ctx) => {
  // Проверяем, что действие выполняет администратор
  if (ctx.from.id !== ADMIN_ID) {
    return ctx.answerCbQuery('У вас нет прав для выполнения этого действия.');
  }

  const userIdToDeny = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();

  try {
    const userManagement = require('./src/utils/userManagement'); // Локальный импорт
    const success = await userManagement.denyUserRequest(userIdToDeny);

    if (success) {
      await ctx.editMessageText(
        `❌ Заявка пользователя ${userIdToDeny} отклонена.`
      );
      await ctx.telegram.sendMessage(userIdToDeny, '😔 Ваша заявка на доступ была отклонена.');
    } else {
      await ctx.reply(`❌ Произошла ошибка при отклонении заявки пользователя ${userIdToDeny}.`);
    }
  } catch (error) {
    logger.error(`Ошибка при обработке отклонения заявки для пользователя ${userIdToDeny}:`, error);
    await ctx.reply(`Произошла внутренняя ошибка при отклонении заявки пользователя ${userIdToDeny}.`);
  }
});

// Глобальный обработчик ответов админа на тикеты
bot.on('text', async (ctx, next) => {
  // Проверяем, является ли сообщение ответом (reply) и отправлено ли оно админом
  if (ctx.message.reply_to_message && ctx.from.id === ADMIN_ID) {
    const repliedMessage = ctx.message.reply_to_message;
    const caption = repliedMessage.caption;
    
    // Ищем в подписи отвеченного сообщения ID тикета
    const ticketMatch = caption && caption.match(/#(\d+)/);
    if (ticketMatch && ticketMatch[1]) {
      const ticketId = parseInt(ticketMatch[1]);
      const adminResponseText = ctx.message.text;

      try {
        // Находим пользователя по ID тикета
        const ticketRes = await query('SELECT user_id FROM support_tickets WHERE id = $1', [ticketId]);
        if (ticketRes.rows.length > 0) {
          const targetUserId = ticketRes.rows[0].user_id;

          // Обновляем тикет в БД
          await query(
            "UPDATE support_tickets SET status = 'closed', admin_response = $1 WHERE id = $2",
            [adminResponseText, ticketId]
          );

          // Отправляем ответ пользователю
          await ctx.telegram.sendMessage(targetUserId, `*Ответ от поддержки по вашему обращению #${ticketId}:*\n\n${adminResponseText}`, { parse_mode: 'Markdown' });

          // Уведомляем админа, что ответ доставлен
          await ctx.reply(`✅ Ваш ответ на тикет #${ticketId} успешно отправлен пользователю.`);
          logger.info(`Admin replied to ticket #${ticketId}. Ticket closed.`);

        } else {
          await ctx.reply(`❌ Не удалось найти тикет с ID #${ticketId} в базе данных.`);
        }
      } catch (error) {
        logger.error(`Error processing admin reply to ticket #${ticketId}:`, error);
        await ctx.reply('Произошла ошибка при обработке вашего ответа.');
      }
      return; // Прерываем дальнейшую обработку, так как это был ответ на тикет
    }
  }

  // Если это не ответ на тикет, передаем управление дальше
  return next();
});

bot.catch((err, ctx) => {
  logger.error(`Ошибка для @${ctx.from.username} (${ctx.from.id}) в чате ${ctx.chat.id}:`, err);
});

bot.launch();

// Обработка graceful shutdown
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));