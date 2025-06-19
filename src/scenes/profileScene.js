const { Scenes, Markup } = require('telegraf');
const { findUser } = require('../utils/userManagement');
const logger = require('../utils/logger');
const keyboards = require('../keyboards/keyboards');
const helpers = require('../utils/helpers');

const scene = new Scenes.BaseScene('profile');

scene.enter(async (ctx) => {
  const userId = ctx.from.id;
  const user = await findUser(userId);

  if (!user) {
    logger.error(`User not found in profileScene: ${userId}`);
    await ctx.reply('Произошла ошибка, не удалось найти ваш профиль.');
    return ctx.scene.leave();
  }

  const subscriptionEndDate = user.subscriptionEndDate 
    ? new Date(user.subscriptionEndDate).toLocaleDateString('ru-RU') 
    : 'не активна';

  const profileText = [
    `*👤 Ваш профиль*`,
    `*ID:* \`${user.id}\``,
    `*Имя:* ${user.name || 'не указано'}`,
    `*Подписка:* ${user.subscriptionType}`,
    `*Активна до:* ${subscriptionEndDate}`
  ].join('\n');

  await helpers.safeEdit(ctx, profileText, {
    ...keyboards.getProfileKeyboard(),
    parse_mode: 'Markdown'
  });
});

scene.action('to_menu', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.scene.leave();
    const user = await findUser(ctx.from.id);
    await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user.isAdmin));
});

// Заглушки для будущих сцен
scene.action('subscription', async (ctx) => {
    await ctx.answerCbQuery('Раздел "Подписка" в разработке.');
});

scene.action('materials_management', async (ctx) => {
    await ctx.scene.enter('materialsScene');
});

scene.action('support', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.scene.enter('supportScene');
});


scene.leave((ctx) => {
    // Можно очистить состояние сцены, если нужно
});

module.exports = scene; 