const { Scenes, Markup } = require('telegraf');
// const { loadUsers, saveUsers } = require('../utils/userManagement'); // Удаляем старый импорт
const { addUser, findUser } = require('../utils/userManagement'); // Используем новые асинхронные функции
// const mainMenuKeyboard = require('../keyboards/mainMenuKeyboard'); // Удаляем старый импорт
const keyboards = require('../keyboards/keyboards'); // Используем новый импорт для всех клавиатур
const logger = require('../utils/logger'); // Добавляем импорт логгера

// Удаляем ADMIN_ID отсюда, он будет передан через ctx.scene.enter
// const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const requestAccessScene = new Scenes.BaseScene('requestAccessScene');

// Универсальная функция безопасного редактирования сообщения (как в других сценах)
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
      logger.error('Не удалось отредактировать существующее сообщение в requestAccessScene, отправляю новое:', e); // Изменено на logger.error
      const newMsg = await ctx.reply(text, extra);
      ctx.scene.state.mainMessage = newMsg;
    }
  } else {
    logger.warn('Не найдено действительное mainMessage в requestAccessScene, отправляю новое сообщение.'); // Изменено на logger.warn
    const newMsg = await ctx.reply(text, extra);
    ctx.scene.state.mainMessage = newMsg;
  }
}

requestAccessScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered requestAccessScene`);
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в requestAccessScene:', e); // Изменено на logger.warn
    }
  }

  ctx.scene.state.ADMIN_ID = ctx.scene.state.ADMIN_ID; // Получаем ADMIN_ID из переданного состояния
  ctx.scene.state.request = {}; // Инициализируем объект для хранения данных заявки
  // Всегда отправляем новое сообщение при входе в сцену запроса доступа
  const msg = await ctx.reply(
    `📝 Для получения доступа, пожалуйста, ответьте на несколько вопросов.\nВведите ваше имя:`,
    Markup.inlineKeyboard([[Markup.button.callback('⬅️ Назад', 'back_action')]]) // Заменено на универсальную клавиатуру
  );
  ctx.scene.state.mainMessage = msg;
  ctx.scene.state.waitingForName = true;
});

requestAccessScene.on('text', async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в requestAccessScene:', e); // Изменено на logger.warn
    }
  }

  if (ctx.scene.state.waitingForName) {
    ctx.scene.state.request.name = ctx.message.text.trim();
    await ctx.deleteMessage(); // Удаляем сообщение пользователя

    // Удаляем предыдущее сообщение бота (с запросом имени и инлайн-клавиатурой)
    if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      } catch (e) {
        logger.warn('Не удалось удалить предыдущее сообщение бота для запроса имени:', e); // Изменено на logger.warn
      }
    }

    // Отправляем новое сообщение с запросом телефона и обычной клавиатурой
    const newMsg = await ctx.reply(
      '📱 Пожалуйста, поделитесь своим номером телефона (кнопкой или текстом):',
      Markup.keyboard([[{ text: 'Поделиться номером телефона', request_contact: true }]])
        .resize()
        .oneTime()
    );
    ctx.scene.state.mainMessage = newMsg; // Обновляем mainMessage на новое сообщение
    
    ctx.scene.state.waitingForName = false;
    ctx.scene.state.waitingForPhone = true;
  } else if (ctx.scene.state.waitingForSource) {
    ctx.scene.state.request.source = ctx.message.text.trim();
    await ctx.deleteMessage(); // Удаляем сообщение пользователя

    // Все данные собраны, отправляем администратору
    const newUserId = ctx.from.id;
    const newUserName = ctx.from.first_name || ctx.from.username;
    const requestData = ctx.scene.state.request;

    // Используем findUser для проверки существования пользователя и addUser для добавления/обновления
    let userToProcess = await findUser(newUserId); // Асинхронный вызов

    const userObject = {
      id: newUserId,
      telegram_username: ctx.from.username || null, // Обновляем telegram_username
      name: requestData.name,
      phoneNumber: requestData.phone,
      source: requestData.source,
      isApproved: false, // Всегда устанавливаем false при новой заявке
      isAdmin: false, // Всегда устанавливаем false при новой заявке
      addedBy: userToProcess && userToProcess.addedBy ? userToProcess.addedBy : null // Сохраняем, если уже есть, иначе null (будет установлено админом)
    };
    await addUser(userObject); // Асинхронный вызов: добавит или обновит пользователя

    const requestText = `🆕 *Новая заявка на доступ:*
Пользователь: ${newUserName} (ID: ${newUserId})
Имя: ${requestData.name}
Телефон: ${requestData.phone}
Откуда узнал: ${requestData.source}`; 

    const adminKeyboard = Markup.inlineKeyboard([
      [Markup.button.callback('✅ Доступ: Фабрика', `approve_fabric_${newUserId}`)],
      [Markup.button.callback('✅ Доступ: Заказчик', `approve_customer_${newUserId}`)],
      [Markup.button.callback('✅ Доступ: Поставщик', `approve_supplier_${newUserId}`)],
      [Markup.button.callback('❌ Запретить доступ', `deny_${newUserId}`)]
    ]);

    try {
      await ctx.telegram.sendMessage(ctx.scene.state.ADMIN_ID, requestText, { parse_mode: 'Markdown', ...adminKeyboard });
    } catch (e) {
      logger.error('Не удалось отправить заявку администратору:', e); // Изменено на logger.error
      await safeEdit(ctx, 'Произошла ошибка при отправке заявки. Попробуйте позже.', keyboards.backAndMainMenuKeyboard()); // Добавлена клавиатура
      ctx.scene.leave();
      return;
    }

    // Уведомление пользователю
    // Определяем isAdmin для клавиатуры главного меню
    const userId = ctx.from.id;
    const user = await findUser(userId); // Теперь findUser асинхронная
    const isAdmin = user && user.isAdmin; // Используем isAdmin из обновленных данных пользователя
    await safeEdit(ctx, '✅ Ваша заявка успешно отправлена на рассмотрение администратору. Ожидайте уведомления.', Markup.inlineKeyboard([])); // Асинхронный вызов, передаем isAdmin
    ctx.scene.leave();
  } else {
    // Неожиданный текстовый ввод
    await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или введите запрашиваемую информацию.', Markup.inlineKeyboard([[Markup.button.callback('⬅️ Назад', 'back_action')]])); // Добавлена клавиатура
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

requestAccessScene.on('contact', async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации в requestAccessScene:', e); // Изменено на logger.warn
    }
  }

  if (ctx.scene.state.waitingForPhone) {
    ctx.scene.state.request.phone = ctx.message.contact.phone_number;
    await ctx.deleteMessage(); // Удаляем сообщение пользователя (с контактом)

    // Удаляем предыдущее сообщение бота (с запросом телефона и обычной клавиатурой)
    if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      } catch (e) {
        logger.warn('Не удалось удалить предыдущее сообщение бота для запроса телефона:', e); // Изменено на logger.warn
      }
    }

    // Отправляем новое сообщение с запросом источника и инлайн-клавиатурой
    const newMsg = await ctx.reply(
      '🌍 Откуда вы узнали о нас?',
      Markup.inlineKeyboard([[Markup.button.callback('⬅️ Назад', 'back_action')]]) // Заменено на универсальную клавиатуру
    );
    ctx.scene.state.mainMessage = newMsg; // Обновляем mainMessage на новое сообщение

    ctx.scene.state.waitingForPhone = false;
    ctx.scene.state.waitingForSource = true;
  } else {
    // Неожиданный контакт
    await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
    const errorMsg = await ctx.reply('Пожалуйста, поделитесь своим номером телефона кнопкой.', Markup.inlineKeyboard([[Markup.button.callback('⬅️ Назад', 'back_action')]])); // Добавлена клавиатура
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

// Обработчик для универсальной кнопки "Назад"
requestAccessScene.action('back_action', async (ctx) => {
  logger.info(`Клик "Назад": Пользователь @${ctx.from.username} (${ctx.from.id}) в requestAccessScene`);
  await ctx.answerCbQuery();
  if (ctx.scene.state.waitingForSource) {
    // Из "Откуда вы узнали о нас?" -> "Поделитесь номером телефона"
    const newMsg = await ctx.reply(
      '📱 Пожалуйста, поделитесь своим номером телефона (кнопкой или текстом):',
      Markup.keyboard([[{ text: 'Поделиться номером телефона', request_contact: true }]])
        .resize()
        .oneTime()
    );
    ctx.scene.state.mainMessage = newMsg;
    ctx.scene.state.waitingForSource = false;
    ctx.scene.state.waitingForPhone = true;
  } else if (ctx.scene.state.waitingForName) {
    // Из "Введите ваше имя" -> Главное меню
    await ctx.scene.leave();
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const isAdmin = user && user.isAdmin;
    const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = msg;
  } else {
    // Если состояние не определено (например, после отправки заявки, но не закрытой сцены), вернуться в главное меню
    await ctx.scene.leave();
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const isAdmin = user && user.isAdmin;
    const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = msg;
  }
});

requestAccessScene.action('to_menu', async (ctx) => {
  logger.info(`Клик "В главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из requestAccessScene`);
  await ctx.answerCbQuery();
  // Удаляем сообщение сцены запроса доступа
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      ctx.scene.state.mainMessage = undefined; // Очищаем ссылку
    } catch (e) {
      logger.warn('Не удалось удалить сообщение сцены requestAccess при выходе в меню:', e);
    }
  }
  // Отправляем новое главное меню
  // Определяем isAdmin для клавиатуры главного меню перед выходом
  const userId = ctx.from.id;
  const user = await findUser(userId); // Теперь findUser асинхронная
  const isAdmin = user && user.isAdmin; // Используем isAdmin из обновленных данных пользователя

  const newMainMenuMsg = await ctx.reply('Главное меню:', await keyboards.mainMenu(isAdmin)); // Асинхронный вызов, передаем isAdmin
  ctx.session.mainMessage = newMainMenuMsg;

  ctx.scene.leave();
});

module.exports = { requestAccessScene }; 