const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const { findUser, addUser } = require('../utils/userManagement');
const { safeEdit } = require('../utils/helpers');
const logger = require('../utils/logger');

const profileScene = new Scenes.BaseScene('profileScene');

const cancelEditKeyboard = Markup.inlineKeyboard([
  [Markup.button.callback('Отмена', 'cancel_profile_edit')]
]);

// Выносим логику отображения профиля в отдельную функцию для переиспользования
async function showProfile(ctx) {
  // Логируем вход в сцену только если это действительно вход, а не просто перерисовка
  if (ctx.scene.current) {
    logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered profileScene`);
  }

  // Сначала удаляем предыдущее сообщение, чтобы избежать конфликтов
  if (ctx.session.mainMessage) {
    await ctx.deleteMessage(ctx.session.mainMessage.message_id).catch(() => {});
  }

  const userId = ctx.from.id;
  const user = await findUser(userId);

  if (!user) {
    // Если пользователя нет, просто выходим. leave() обработчик отправит главное меню.
    return ctx.scene.leave();
  }

  const profileInfo = `
*Ваш профиль:*

👤 *Имя:* ${user.name || 'Не указано'}
📞 *Телефон:* ${user.phoneNumber || 'Не указан'}
  `;

  const photoFileId = user.photo_file_id;
  let newMessage;

  if (photoFileId) {
    try {
      newMessage = await ctx.replyWithPhoto(photoFileId, {
        caption: profileInfo,
        parse_mode: 'Markdown',
        ...keyboards.profileMenu(),
      });
    } catch (error) {
      console.error('Ошибка отправки фото профиля:', error);
      // Если фото не найдено, сбрасываем его и отправляем текстовое сообщение
      const currentUser = await findUser(userId);
      if (currentUser) {
        currentUser.photo_file_id = null;
        await addUser(currentUser);
      }
      newMessage = await ctx.reply(`${profileInfo}\n\n(Ваше предыдущее фото не найдено и было сброшено)`, keyboards.profileMenu());
    }
  } else {
    // Если фото нет, просто отправляем текстовое сообщение
    newMessage = await ctx.reply(profileInfo, {
        parse_mode: 'Markdown',
        ...keyboards.profileMenu()
    });
  }
  
  // Сохраняем новое сообщение
  ctx.session.mainMessage = newMessage;
}

profileScene.enter(showProfile);

profileScene.action('edit_name', async (ctx) => {
  logger.info(`Profile Action: User @${ctx.from.username} (${ctx.from.id}) wants to edit name.`);
  if (ctx.session.mainMessage) {
    await ctx.deleteMessage(ctx.session.mainMessage.message_id).catch(() => {});
  }
  const newMessage = await ctx.reply('Введите ваше новое имя:', cancelEditKeyboard);
  ctx.session.mainMessage = newMessage;
  ctx.scene.state.waitingFor = 'name';
});

profileScene.action('edit_photo', async (ctx) => {
  logger.info(`Profile Action: User @${ctx.from.username} (${ctx.from.id}) wants to edit photo.`);
  if (ctx.session.mainMessage) {
    await ctx.deleteMessage(ctx.session.mainMessage.message_id).catch(() => {});
  }
  const newMessage = await ctx.reply('Пожалуйста, отправьте новое фото для профиля (не как документ).', cancelEditKeyboard);
  ctx.session.mainMessage = newMessage;
  ctx.scene.state.waitingFor = 'photo';
});

profileScene.on('text', async (ctx) => {
  const { waitingFor } = ctx.scene.state;
  if (!waitingFor || waitingFor === 'photo') return;

  const userId = ctx.from.id;
  const text = ctx.message.text;

  logger.info(`Profile Input: User @${ctx.from.username} (${ctx.from.id}) entered new data for field "${waitingFor}": "${text}"`);

  // Удаляем сообщение пользователя с новым именем/телефоном
  await ctx.deleteMessage(ctx.message.message_id).catch(() => {});

  try {
    const user = await findUser(userId);
    if (!user) {
      await safeEdit(ctx, 'Произошла ошибка: пользователь не найден.');
      return;
    }

    if (waitingFor === 'name') {
      user.name = text;
      await addUser(user);
      const msg = await ctx.reply('✅ Ваше имя обновлено.');
      setTimeout(() => ctx.deleteMessage(msg.message_id).catch(() => {}), 3000);
    }
  } catch (error) {
    console.error(`Ошибка обновления данных пользователя ${userId}:`, error);
    const msg = await ctx.reply('Произошла ошибка при обновлении данных.');
    setTimeout(() => ctx.deleteMessage(msg.message_id).catch(() => {}), 3000);
  }

  ctx.scene.state.waitingFor = null;
  // Вместо reenter() просто снова показываем обновленный профиль
  await showProfile(ctx);
});

profileScene.on('photo', async (ctx) => {
  const { waitingFor } = ctx.scene.state;
  if (waitingFor !== 'photo') return;
  
  logger.info(`Profile Input: User @${ctx.from.username} (${ctx.from.id}) sent a photo to update profile.`);
  // Удаляем сообщение пользователя с фото
  await ctx.deleteMessage(ctx.message.message_id).catch(() => {});

  const userId = ctx.from.id;
  const photoFileId = ctx.message.photo.pop().file_id;

  try {
    const user = await findUser(userId);
    if (!user) {
      await safeEdit(ctx, 'Произошла ошибка: пользователь не найден.');
      return;
    }
    user.photo_file_id = photoFileId;
    await addUser(user);
    const msg = await ctx.reply('✅ Фото профиля обновлено.');
    setTimeout(() => ctx.deleteMessage(msg.message_id).catch(() => {}), 3000);
  } catch (error) {
    console.error(`Ошибка обновления фото пользователя ${userId}:`, error);
    const msg = await ctx.reply('Произошла ошибка при обновлении фото.');
    setTimeout(() => ctx.deleteMessage(msg.message_id).catch(() => {}), 3000);
  }

  ctx.scene.state.waitingFor = null;
  // Снова показываем профиль для отображения нового фото
  await showProfile(ctx);
});

profileScene.action('cancel_profile_edit', async (ctx) => {
  logger.info(`Profile Action: User @${ctx.from.username} (${ctx.from.id}) canceled profile edit.`);
  await ctx.answerCbQuery();
  ctx.scene.state.waitingFor = null;
  await showProfile(ctx);
});

profileScene.action('support', async (ctx) => {
  logger.info(`Profile Action: User @${ctx.from.username} (${ctx.from.id}) is entering supportScene from profile.`);
  await ctx.scene.enter('supportScene');
});

profileScene.action('back_to_main_menu', async (ctx) => {
  logger.info(`Клик "Назад в главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из profileScene`);
  await ctx.answerCbQuery();
  await ctx.scene.leave();
});

profileScene.leave(async (ctx) => {
  // При выходе из сцены профиля мы хотим плавно вернуться в главное меню.
  // Удаляем старое сообщение (профиля) и отправляем новое (главное меню).
  if (ctx.session.mainMessage) {
      await ctx.deleteMessage(ctx.session.mainMessage.message_id).catch(() => {});
  }
  const user = await findUser(ctx.from.id);
  const newMainMenu = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(user && user.isAdmin));
  ctx.session.mainMessage = newMainMenu;
});

// Убираем общий обработчик 'message', чтобы избежать лишних сообщений.
// Пользователь должен взаимодействовать через кнопки или вводить данные по запросу.
// profileScene.on('message', async (ctx) => { ... });

module.exports = { profileScene }; 