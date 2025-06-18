const { Scenes, Markup } = require('telegraf');
const { loadUsers, saveUsers } = require('../utils/userManagement');
const mainMenuKeyboard = require('../keyboards/mainMenuKeyboard');

// Удаляем ADMIN_ID отсюда, он будет передан через ctx.scene.enter
// const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const scene = new Scenes.BaseScene('requestAccess');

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
      console.error('Не удалось отредактировать существующее сообщение в requestAccessScene, отправляю новое:', e);
      const newMsg = await ctx.reply(text, extra);
      ctx.scene.state.mainMessage = newMsg;
    }
  } else {
    console.warn('Не найдено действительное mainMessage в requestAccessScene, отправляю новое сообщение.');
    const newMsg = await ctx.reply(text, extra);
    ctx.scene.state.mainMessage = newMsg;
  }
}

scene.enter(async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      console.warn('Не удалось удалить сообщение об ошибке валидации в requestAccessScene:', e);
    }
  }

  ctx.scene.state.ADMIN_ID = ctx.scene.state.ADMIN_ID; // Получаем ADMIN_ID из переданного состояния
  ctx.scene.state.request = {}; // Инициализируем объект для хранения данных заявки
  // Всегда отправляем новое сообщение при входе в сцену запроса доступа
  const msg = await ctx.reply(
    `📝 Для получения доступа, пожалуйста, ответьте на несколько вопросов.
Введите ваше имя:`,
    Markup.inlineKeyboard([[{ text: '❌ Отмена', callback_data: 'to_menu' }]])
  );
  ctx.scene.state.mainMessage = msg;
  ctx.scene.state.waitingForName = true;
});

scene.on('text', async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      console.warn('Не удалось удалить сообщение об ошибке валидации в requestAccessScene:', e);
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
        console.warn('Не удалось удалить предыдущее сообщение бота для запроса имени:', e);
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

    // Загружаем пользователей и ищем существующего
    const users = loadUsers();
    let userToUpdate = users.find(u => u.id === newUserId);

    if (userToUpdate) {
      // Пользователь существует, обновляем его данные
      userToUpdate.first_name = newUserName;
      userToUpdate.username = ctx.from.username || null;
      userToUpdate.name = requestData.name;
      userToUpdate.phoneNumber = requestData.phone;
      userToUpdate.source = requestData.source;
      userToUpdate.status = 'pending'; // Всегда устанавливаем 'pending' при новом запросе
      userToUpdate.role = 'guest'; // Всегда устанавливаем 'guest' при новом запросе
      userToUpdate.requestDate = new Date().toISOString();
    } else {
      // Новый пользователь, создаем и добавляем
      const newUser = {
        id: newUserId,
        first_name: newUserName,
        username: ctx.from.username || null,
        name: requestData.name,
        phoneNumber: requestData.phone,
        source: requestData.source,
        status: 'pending', // Устанавливаем статус 'pending'
        role: 'guest', // По умолчанию роль guest до одобрения
        requestDate: new Date().toISOString() // Дата и время запроса
      };
      users.push(newUser);
    }
    saveUsers(users);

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
      await ctx.telegram.sendMessage(ctx.scene.state.ADMIN_ID, requestText, { parse_mode: 'Markdown', ...adminKeyboard }); // Используем ADMIN_ID из состояния
    } catch (e) {
      console.error('Не удалось отправить заявку администратору:', e);
      await safeEdit(ctx, 'Произошла ошибка при отправке заявки. Попробуйте позже.', Markup.inlineKeyboard([[{ text: '❌ Отмена', callback_data: 'to_menu' }]]));
      ctx.scene.leave();
      return;
    }

    // Уведомление пользователю
    await safeEdit(ctx, '✅ Ваша заявка успешно отправлена на рассмотрение администратору. Ожидайте уведомления.', mainMenuKeyboard);
    ctx.scene.leave();
  } else {
    // Неожиданный текстовый ввод
    await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
    const errorMsg = await ctx.reply('Пожалуйста, используйте кнопки или введите запрашиваемую информацию.');
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

scene.on('contact', async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      console.warn('Не удалось удалить сообщение об ошибке валидации в requestAccessScene:', e);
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
        console.warn('Не удалось удалить предыдущее сообщение бота для запроса телефона:', e);
      }
    }

    // Отправляем новое сообщение с запросом источника и инлайн-клавиатурой
    const newMsg = await ctx.reply(
      '🌍 Откуда вы узнали о нас?',
      Markup.inlineKeyboard([[{ text: '❌ Отмена', callback_data: 'to_menu' }]])
    );
    ctx.scene.state.mainMessage = newMsg; // Обновляем mainMessage на новое сообщение

    ctx.scene.state.waitingForPhone = false;
    ctx.scene.state.waitingForSource = true;
  } else {
    // Неожиданный контакт
    await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
    const errorMsg = await ctx.reply('Пожалуйста, поделитесь своим номером телефона кнопкой.');
    ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
  }
});

scene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  // Удаляем сообщение сцены запроса доступа
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      ctx.scene.state.mainMessage = undefined; // Очищаем ссылку
    } catch (e) {
      console.warn('Не удалось удалить сообщение сцены requestAccess при выходе в меню:', e);
    }
  }
  // Отправляем новое главное меню
  const newMainMenuMsg = await ctx.reply('Главное меню:', mainMenuKeyboard);
  ctx.session.mainMessage = newMainMenuMsg;

  ctx.scene.leave();
});

module.exports = scene; 