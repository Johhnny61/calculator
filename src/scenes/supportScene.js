const { Scenes, Markup } = require('telegraf');
const helpers = require('../utils/helpers');
const logger =require('../utils/logger');
const { findUser } = require('../utils/userManagement');
const { query } = require('../db');
const keyboards = require('../keyboards/keyboards');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);
const supportScene = new Scenes.BaseScene('supportScene');

supportScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered supportScene`);
  ctx.scene.state.ticket = {};
  await helpers.safeEdit(ctx, 
    'Пожалуйста, прикрепите ОДНО фото (скриншот), иллюстрирующее проблему.',
    Markup.inlineKeyboard([
      [Markup.button.callback('🔙 Отмена', 'back_to_main_menu')]
    ])
  );
  ctx.scene.state.waitingForPhoto = true;
});

supportScene.on('photo', async (ctx) => {
  if (ctx.scene.state.waitingForPhoto) {
    const photo = ctx.message.photo.pop(); // Берем самое большое разрешение
    ctx.scene.state.ticket.file_id = photo.file_id;
    await ctx.deleteMessage(); // Удаляем сообщение с фото
    
    await helpers.safeEdit(ctx, 
      '✅ Фото получено. Теперь, пожалуйста, опишите вашу проблему одним сообщением.',
      Markup.inlineKeyboard([
        [Markup.button.callback('🔙 Отмена', 'back_to_main_menu')]
      ])
    );
    ctx.scene.state.waitingForPhoto = false;
    ctx.scene.state.waitingForMessage = true;
  }
});

supportScene.on('text', async (ctx) => {
  if (ctx.scene.state.waitingForMessage) {
    ctx.scene.state.ticket.message = ctx.message.text;
    ctx.scene.state.waitingForMessage = false;

    // Сохраняем тикет в БД
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const { message, file_id } = ctx.scene.state.ticket;

    const res = await query(
      'INSERT INTO support_tickets (user_id, user_message, file_id) VALUES ($1, $2, $3) RETURNING id',
      [userId, message, file_id]
    );
    const ticketId = res.rows[0].id;
    
    logger.info(`New support ticket #${ticketId} from user ${userId} created.`);

    // Отправляем уведомление админу
    const userPhone = user.phoneNumber ? `\n📱 Телефон: ${user.phoneNumber}` : '';
    const messageToAdmin = `❗️ Новое обращение в поддержку #${ticketId}\n\nОт: ${user.name} (ID: \`${userId}\`)${userPhone}\n\nСообщение:\n${message}`;

    await ctx.telegram.sendPhoto(ADMIN_ID, file_id, {
      caption: messageToAdmin,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[ Markup.button.callback(`Ответить на тикет #${ticketId}`, `reply_to_ticket_${ticketId}`) ]]
      }
    });

    // Сообщаем пользователю и выходим
    await helpers.safeEdit(ctx, '✅ Ваше обращение принято! Мы свяжемся с вами в ближайшее время.',
      Markup.inlineKeyboard([
        [Markup.button.callback('🏠 Главное меню', 'back_to_main_menu')]
      ])
    );
  }
});

supportScene.action('back_to_main_menu', async (ctx) => {
  logger.info(`Клик "Назад в главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из supportScene`);
  await ctx.answerCbQuery();
  await ctx.scene.leave();
  const user = await findUser(ctx.from.id);
  await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user && user.isAdmin));
});

// Заглушка на случай если пользователь отправит что-то не то
supportScene.on('message', async (ctx) => {
  try {
    await ctx.deleteMessage();
  } catch (e) { /* ignore */ }
  if (ctx.scene.state.waitingForPhoto) {
    await ctx.reply('Пожалуйста, прикрепите фото.').then(msg => setTimeout(() => ctx.telegram.deleteMessage(ctx.chat.id, msg.message_id), 3000));
  }
});

module.exports = { supportScene }; 