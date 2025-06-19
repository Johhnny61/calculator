const { Scenes } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const helpers = require('../utils/helpers');
const { findUser } = require('../utils/userManagement');

const materialsScene = new Scenes.BaseScene('materialsScene');

materialsScene.enter(async (ctx) => {
  await helpers.safeEdit(ctx, 'Выберите, с каким каталогом хотите работать:', keyboards.materialsMenu());
});

materialsScene.action('manage_my_fabrics', (ctx) => ctx.scene.enter('fabricsScene', { catalogType: 'my' }));
materialsScene.action('manage_global_fabrics', (ctx) => ctx.scene.enter('fabricsScene', { catalogType: 'global' }));
materialsScene.action('manage_my_accessories', (ctx) => ctx.scene.enter('accessoriesScene', { catalogType: 'my' }));
materialsScene.action('manage_global_accessories', (ctx) => ctx.scene.enter('accessoriesScene', { catalogType: 'global' }));

materialsScene.action('back_to_main_menu', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.scene.leave();
  const user = await findUser(ctx.from.id);
  const newMainMenu = await ctx.reply('Главное меню', await keyboards.mainMenu(user && user.isAdmin));
  ctx.session.mainMessage = newMainMenu;
});

materialsScene.leave((ctx) => {
  //
});

module.exports = { materialsScene }; 