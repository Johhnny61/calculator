const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const { findUser, addUser } = require('../utils/userManagement');
const { safeEdit } = require('../utils/helpers');

const profileScene = new Scenes.BaseScene('profileScene');

// Выносим логику отображения профиля в отдельную функцию для переиспользования
async function showProfile(ctx) {
  const userId = ctx.from.id;
  const user = await findUser(userId);

  if (!user) {
    await safeEdit(ctx, 'Не удалось найти ваш профиль.');
    return ctx.scene.leave();
  }

  const profileInfo = `
*Ваш профиль:*

👤 *Имя:* ${user.name || 'Не указано'}
📞 *Телефон:* ${user.phoneNumber || 'Не указан'}
  `;

  const photoFileId = user.photo_file_id;

  if (photoFileId) {
    try {
      // Сначала удаляем старое сообщение, если оно есть
      if(ctx.scene.state.mainMessage) await ctx.deleteMessage(ctx.scene.state.mainMessage.message_id).catch(() => {});

      const photoMessage = await ctx.replyWithPhoto(photoFileId, {
        caption: profileInfo,
        parse_mode: 'Markdown',
        ...keyboards.profileMenu(),
      });
      ctx.scene.state.mainMessage = photoMessage;
    } catch (error) {
      console.error('Ошибка отправки фото профиля:', error);
      const currentUser = await findUser(userId);
      if (currentUser) {
        currentUser.photo_file_id = null;
        await addUser(currentUser);
      }
      // Используем safeEdit, чтобы заменить сообщение с ошибкой на новое
      const textMessage = await safeEdit(ctx, `${profileInfo}\n\n(Ваше предыдущее фото не найдено и было сброшено)`, keyboards.profileMenu());
      ctx.scene.state.mainMessage = textMessage;
    }
  } else {
    // Для текстового профиля используем safeEdit, чтобы избежать дублирования
    const textMessage = await safeEdit(ctx, profileInfo, keyboards.profileMenu());
    ctx.scene.state.mainMessage = textMessage;
  }
}

profileScene.enter(showProfile);

profileScene.action('edit_name', async (ctx) => {
  await safeEdit(ctx, 'Введите ваше новое имя:');
  ctx.scene.state.waitingFor = 'name';
});

profileScene.action('edit_photo', async (ctx) => {
  await safeEdit(ctx, 'Пожалуйста, отправьте новое фото для профиля (не как документ).');
  ctx.scene.state.waitingFor = 'photo';
});

profileScene.on('text', async (ctx) => {
  const { waitingFor } = ctx.scene.state;
  if (!waitingFor || waitingFor === 'photo') return;

  const userId = ctx.from.id;
  const text = ctx.message.text;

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

profileScene.action('back_to_main_menu', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.scene.leave();
});

profileScene.leave(async (ctx) => {
  if (ctx.scene.state.mainMessage) {
    try {
      await ctx.deleteMessage(ctx.scene.state.mainMessage.message_id);
    } catch(e) {}
  }
  const user = await findUser(ctx.from.id);
  const userIsAdmin = user ? user.isAdmin : false;
  const message = await ctx.reply('Вы вернулись в главное меню.', await keyboards.mainMenu(userIsAdmin));
  ctx.session.mainMessage = message;
});

// Убираем общий обработчик 'message', чтобы избежать лишних сообщений.
// Пользователь должен взаимодействовать через кнопки или вводить данные по запросу.
// profileScene.on('message', async (ctx) => { ... });

module.exports = { profileScene }; 