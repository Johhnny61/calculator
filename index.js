require('dotenv').config();
const { Telegraf, Scenes, session, Markup } = require('telegraf');
const calculatorScene = require('./src/scenes/calculatorScene');
const fabricsScene = require('./src/scenes/fabricsScene');
const accessoriesScene = require('./src/scenes/accessoriesScene');
const requestAccessScene = require('./src/scenes/requestAccessScene');
const getMainMenuKeyboard = require('./src/keyboards/mainMenuKeyboard');
const { loadUsers, saveUsers } = require('./src/utils/userManagement');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);
console.log('Загруженный ADMIN_ID:', ADMIN_ID);

const bot = new Telegraf(process.env.BOT_TOKEN);
const adminScene = require('./src/scenes/adminScene');
const stage = new Scenes.Stage([calculatorScene, fabricsScene, accessoriesScene, requestAccessScene, adminScene]);

bot.use(session());
bot.use(stage.middleware());

// Глобальный middleware для контроля доступа
bot.use(async (ctx, next) => {
  const userId = ctx.from.id;
  const users = loadUsers();
  const user = users.find(u => u.id === userId);
  const isAdmin = user && user.id === ADMIN_ID;

  // Разрешаем команду /start всегда
  if (ctx.message && ctx.message.text === '/start') {
    return next();
  }

  // Разрешаем действия, связанные с запросом доступа, всегда
  if (ctx.callbackQuery && ['request_access', 'approve_fabric', 'approve_customer', 'approve_supplier', 'deny'].some(action => ctx.callbackQuery.data.startsWith(action))) {
    return next();
  }

  // Если пользователь не найден или является гостем, ограничиваем доступ
  if (!user || user.role === 'guest') {
    if (ctx.callbackQuery) {
      // Для callback-запросов от кнопок главного меню
      if ([ 'go_calc', 'fabrics_manage', 'accessories_manage', 'menu_profile', 'admin_panel' ].includes(ctx.callbackQuery.data)) {
        await ctx.answerCbQuery('У вас нет доступа к этой функции. Пожалуйста, запросите доступ.');
        // Отправляем или редактируем сообщение с приглашением запросить доступ
        const guestMessage = await ctx.reply(
          '👋 Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.',
          Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]])
        );
        ctx.session.mainMessage = guestMessage; // Обновляем основное сообщение сессии
        return; // Останавливаем обработку
      }
    }
    // Для любого другого текстового ввода или неподдерживаемых команд
    if (ctx.message) {
      await ctx.reply(
        '👋 Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.',
        Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]])
      );
      return; // Останавливаем обработку
    }
    // Если это callback-запрос для неразрешенного действия (не из основного меню), просто отвечаем
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('У вас нет доступа к этой функции. Пожалуйста, запросите доступ.');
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
  const users = loadUsers();
  let user = users.find(u => u.id === userId);
  const isAdmin = userId === ADMIN_ID;

  if (!user) {
    // Новый пользователь, добавляем как гостя
    user = { id: userId, username: ctx.from.username, first_name: ctx.from.first_name, role: 'guest', status: 'pending' };
    users.push(user);
    saveUsers(users);
    const guestMessage = await ctx.reply(
      '👋 Привет! Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.',
      Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]])
    );
    ctx.session.mainMessage = guestMessage;
  } else if (user.role === 'guest') { // Изменено: любой гость (pending или approved)
    // Любой гость (pending или approved guest) получает ограниченный доступ
    const guestMessage = await ctx.reply(
      '👋 Ваш доступ ограничен. Пожалуйста, запросите доступ, чтобы использовать все функции бота.',
      Markup.inlineKeyboard([[{ text: '🔑 Получить доступ', callback_data: 'request_access' }]])
    );
    ctx.session.mainMessage = guestMessage;
  } else {
    // Существующий пользователь с разрешенной ролью (fabric, customer, supplier, admin)
    const msg = await ctx.reply('Добро пожаловать!', getMainMenuKeyboard(isAdmin));
    ctx.session.mainMessage = msg;
  }
});

// Обработчики меню
bot.action('go_calc', async (ctx) => {
  await ctx.answerCbQuery();
  console.log('index.js: go_calc: Текущий ctx.session.mainMessage перед удалением:', ctx.session.mainMessage ? ctx.session.mainMessage.message_id : 'undefined');
  if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
      ctx.session.mainMessage = undefined; // Очищаем ссылку после удаления
      console.log('index.js: go_calc: Сообщение главного меню успешно удалено.');
    } catch (e) {
      console.warn('index.js: go_calc: Не удалось удалить сообщение главного меню для калькулятора:', e);
    }
  }
  ctx.scene.enter('calculator'); // Входим в сцену, сцена отправит новое сообщение
});

bot.action('fabrics_manage', async (ctx) => {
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
      console.warn('Не удалось отредактировать сообщение главного меню для тканей, отправляю новое:', e);
      const newMsg = await ctx.reply('📦 Управление тканями:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
      ctx.scene.enter('fabricsManager', { mainMessage: newMsg });
    }
  } else {
    const newMsg = await ctx.reply('📦 Управление тканями:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
    ctx.scene.enter('fabricsManager', { mainMessage: newMsg });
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
      console.warn('Не удалось отредактировать сообщение главного меню для фурнитуры, отправляю новое:', e);
      const newMsg = await ctx.reply('🔩 Управление фурнитурой:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
      ctx.scene.enter('accessoriesManager', { mainMessage: newMsg });
    }
  } else {
    const newMsg = await ctx.reply('🔩 Управление фурнитурой:', { reply_markup: { inline_keyboard: [[{ text: '🔙 В меню', callback_data: 'exit_to_menu' }]] } });
    console.log('index.js: Передача newMsg в accessoriesManager (mainMessage не найдено):', newMsg);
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
      console.warn('Не удалось удалить сообщение главного меню при запросе доступа:', e);
    }
  }
  ctx.scene.enter('requestAccess', { ADMIN_ID: ADMIN_ID });
});

// Обработчики для кнопок одобрения/отклонения заявок (добавить позже)
bot.action(/^(approve_fabric|approve_customer|approve_supplier|deny)_(.+)$/, async (ctx) => {
  const [action, userIdToModify] = ctx.match.slice(1);
  const userId = parseInt(userIdToModify);
  const users = loadUsers();
  const userIndex = users.findIndex(u => u.id === userId);

  if (userIndex === -1) {
    await ctx.answerCbQuery('Пользователь не найден.');
    // Если пользователь не найден в users.json, значит, это старая заявка или ошибка.
    // Попробуем удалить кнопки, чтобы избежать повторных ошибок.
    try {
      await ctx.editMessageReplyMarkup({}); 
    } catch (e) {
      console.warn('Не удалось удалить кнопки из сообщения администратора для несуществующего пользователя:', e);
    }
    return;
  }

  const targetUser = users[userIndex];
  let responseText = '';
  let userNotificationText = '';

  // Информация об администраторе, который одобрил/отклонил
  const adminId = ctx.from.id;
  const adminName = ctx.from.first_name || ctx.from.username || 'Неизвестный администратор';

  if (action === 'deny') {
    targetUser.status = 'denied';
    targetUser.role = 'guest'; // Отклоненные пользователи остаются гостями
    targetUser.addedBy = {
      id: adminId,
      name: adminName,
      date: new Date().toISOString()
    };
    responseText = `❌ Доступ для пользователя ${targetUser.name || targetUser.first_name || targetUser.username} (ID: ${userId}) запрещен.`;
    userNotificationText = '❌ Ваш запрос на доступ был отклонен администратором.';
  } else {
    const role = action.split('_')[1]; // 'fabric', 'customer', 'supplier'
    targetUser.role = role;
    targetUser.status = 'approved';
    targetUser.addedBy = {
      id: adminId,
      name: adminName,
      date: new Date().toISOString()
    };
    responseText = `✅ Доступ для пользователя ${targetUser.name || targetUser.first_name || targetUser.username} (ID: ${userId}) разрешен с ролью: ${role}.`;
    userNotificationText = `🎉 Ваш доступ к боту разрешен! Ваша роль: *${role.charAt(0).toUpperCase() + role.slice(1)}*. Теперь вы можете пользоваться всеми функциями.`;
  }
  
  saveUsers(users);
  await ctx.answerCbQuery(responseText);
  // Отправляем уведомление пользователю
  try {
    await ctx.telegram.sendMessage(userId, userNotificationText, { parse_mode: 'Markdown', ...getMainMenuKeyboard(ctx.state.isAdmin) });
  } catch (e) {
    console.error(`Не удалось отправить уведомление пользователю ${userId}:`, e);
  }
  // Редактируем сообщение с запросом в админ чате, чтобы убрать кнопки
  try {
    await ctx.editMessageReplyMarkup({}); // Удаляем кнопки из сообщения администратора
  } catch (e) {
    console.warn('Не удалось удалить кнопки из сообщения администратора:', e);
  }
});

bot.action('admin_panel', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.from.id === ADMIN_ID) {
    if (ctx.session.mainMessage && ctx.session.mainMessage.message_id) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat.id, ctx.session.mainMessage.message_id);
        ctx.session.mainMessage = undefined; 
      } catch (e) {
        console.warn('Не удалось удалить сообщение главного меню при входе в админ панель:', e);
      }
    }
    ctx.scene.enter('adminPanel');
  } else {
    await ctx.answerCbQuery('У вас нет прав доступа к админ панели.');
  }
});

bot.launch().then(() => console.log('Бот запущен'));