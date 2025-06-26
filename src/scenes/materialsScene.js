const { Scenes } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const helpers = require('../utils/helpers');
const { findUser } = require('../utils/userManagement');
const logger = require('../utils/logger');

const materialsScene = new Scenes.BaseScene('materialsScene');

materialsScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered materialsScene`);
  await helpers.safeEdit(ctx, 'Выберите, с каким каталогом хотите работать:', keyboards.materialsMenu());
});

materialsScene.action('manage_my_fabrics', (ctx) => {
  ctx.scene.enter('fabricsScene', { catalogType: 'my', mainMessage: ctx.session.mainMessage });
});
materialsScene.action('manage_global_fabrics', (ctx) => {
  ctx.scene.enter('fabricsScene', { catalogType: 'global', mainMessage: ctx.session.mainMessage });
});
materialsScene.action('manage_my_accessories', (ctx) => {
  ctx.scene.enter('accessoriesScene', { catalogType: 'my', mainMessage: ctx.session.mainMessage });
});
materialsScene.action('manage_global_accessories', (ctx) => {
  ctx.scene.enter('accessoriesScene', { catalogType: 'global', mainMessage: ctx.session.mainMessage });
});
materialsScene.action('manage_my_categories', (ctx) => {
  ctx.scene.enter('categoriesScene', { catalogType: 'my', mainMessage: ctx.session.mainMessage });
});
materialsScene.action('manage_global_categories', (ctx) => {
  ctx.scene.enter('categoriesScene', { catalogType: 'global', mainMessage: ctx.session.mainMessage });
});

materialsScene.action('back_to_main_menu', async (ctx) => {
  logger.info(`Клик "Назад в главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из materialsScene`);
  await ctx.answerCbQuery();
  await ctx.scene.leave();
  
  const user = await findUser(ctx.from.id);
  await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user && user.isAdmin));
});

materialsScene.leave((ctx) => {
  //
});

module.exports = { materialsScene }; 