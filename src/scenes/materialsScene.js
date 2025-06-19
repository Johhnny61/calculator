const { Scenes } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const helpers = require('../utils/helpers');

const scene = new Scenes.BaseScene('materialsScene');

scene.enter(async (ctx) => {
  await helpers.safeEdit(ctx, 'Выберите, с каким каталогом хотите работать:', keyboards.getMaterialsKeyboard());
});

scene.action('manage_my_fabrics', (ctx) => ctx.scene.enter('fabricsScene', { catalogType: 'my' }));
scene.action('manage_global_fabrics', (ctx) => ctx.scene.enter('fabricsScene', { catalogType: 'global' }));
scene.action('manage_my_accessories', (ctx) => ctx.scene.enter('accessoriesScene', { catalogType: 'my' }));
scene.action('manage_global_accessories', (ctx) => ctx.scene.enter('accessoriesScene', { catalogType: 'global' }));

scene.action('back_to_profile', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.scene.enter('profile');
});

scene.leave((ctx) => {
  //
});

module.exports = scene; 