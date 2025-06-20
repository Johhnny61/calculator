const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const { loadFabricsData, addFabric, updateFabric, deleteFabric, resetFabricsToDefault, safeEdit } = require('../utils/helpers');
const logger = require('../utils/logger');
const { findUser } = require('../utils/userManagement');

const fabricsScene = new Scenes.BaseScene('fabricsScene');

async function showFabricList(ctx, successMessage = null) {
  try {
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const catalogType = ctx.scene.state.catalogType || 'my';
    const fabrics = await loadFabricsData(userId, catalogType);
    let title = catalogType === 'my' ? '📦 Мои ткани' : '🌐 Общие ткани';

    if (successMessage) {
      title = `${successMessage}\n\n${title}`;
    }
    
    await safeEdit(ctx, title, fabricsKeyboard(fabrics, catalogType, user.isAdmin));
  } catch (error) {
    logger.error('Ошибка в showFabricList:', error);
    await ctx.reply('Произошла ошибка. Попробуйте снова.');
    await ctx.scene.leave();
  }
}

fabricsScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered fabricsScene`);
  const catalogType = ctx.scene.state.catalogType || 'my';
  ctx.scene.state.catalogType = catalogType;
  await showFabricList(ctx);
});

fabricsScene.action('back_to_fabrics_list', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.editing = null;
  ctx.scene.state.waitingForFabric = false;
  await showFabricList(ctx);
});

const fabricsKeyboard = (fabrics, catalogType, isAdmin) => {
  const buttons = fabrics.map(f => Markup.button.callback(`${f.name} - ${f.price} $`, `edit_fabric_${f.id}`));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  if (catalogType === 'my' || isAdmin) {
    const managementButtons = [];
    managementButtons.push(Markup.button.callback('➕ Добавить', 'add_fabric'));
    if (catalogType === 'my') {
      managementButtons.push(Markup.button.callback('🔄 Сбросить', 'reset_fabrics'));
    }
    rows.push(managementButtons);
  }

  rows.push([Markup.button.callback('🔙 Назад', 'back_to_materials_menu')]);
  
  return Markup.inlineKeyboard(rows);
};

fabricsScene.action('back_to_materials_menu', (ctx) => {
  logger.info(`Клик "Назад": Пользователь @${ctx.from.username} (${ctx.from.id}) из fabricsScene в materialsScene`);
  ctx.scene.enter('materialsScene');
});

fabricsScene.action('add_fabric', async (ctx) => {
  await ctx.answerCbQuery();
  const catalogType = ctx.scene.state.catalogType;
  const title = catalogType === 'my' ? `для вашего каталога` : `для общего каталога`;
  await safeEdit(ctx, `✏️ Введите название и цену в формате: "Название 100" ${title}`, { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_fabrics_list')]] } });
  ctx.scene.state.waitingForFabric = true;
});

fabricsScene.action(/^edit_fabric_(\d+)$/, async (ctx) => {
  const fabricId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  const fabrics = await loadFabricsData(userId, catalogType);
  const fabric = fabrics.find(f => f.id === fabricId);
  
  if (fabric) {
    const user = await findUser(userId);
    await ctx.answerCbQuery();
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${fabric.name} - ${fabric.price} $`,
      editFabricKeyboard(fabric, catalogType, user.isAdmin)
    );
  } else {
    logger.warn(`Ткань с ID ${fabricId} не найдена для редактирования.`);
    await ctx.answerCbQuery('Ткань не найдена. Попробуйте снова.', true);
    await showFabricList(ctx);
  }
});

const editFabricKeyboard = (fabric, catalogType, isAdmin) => {
  const rows = [];
  if (catalogType === 'my' || isAdmin) {
    rows.push([
      Markup.button.callback('✏️ Название', `change_name_${fabric.id}`),
      Markup.button.callback('💵 Цена', `change_price_${fabric.id}`)
    ]);
    rows.push([Markup.button.callback('❌ Удалить', `delete_fabric_${fabric.id}`)]);
  }
  rows.push([Markup.button.callback('🔙 Назад', 'back_to_fabrics_list')]);
  return Markup.inlineKeyboard(rows);
};

fabricsScene.action(/^change_(name|price)_(\d+)$/, async (ctx) => {
  const field = ctx.match[1];
  const fabricId = parseInt(ctx.match[2]);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `Введите новое ${field === 'name' ? 'название' : 'цену'} для ткани:`,
    { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_fabrics_list')]] } }
  );
  
  ctx.scene.state.editing = { fabricId, field };
});

fabricsScene.action(/^delete_fabric_(\d+)$/, async (ctx) => {
  const fabricId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  const userIdToDelete = catalogType === 'my' ? userId : null;

  const success = await deleteFabric(fabricId, userIdToDelete);
  
  if (success) {
    await ctx.answerCbQuery('✅ Ткань удалена!', true);
    await showFabricList(ctx);
  } else {
    await ctx.answerCbQuery('❌ Ошибка при удалении ткани. Убедитесь, что вы удаляете из правильного каталога.', true);
  }
});

fabricsScene.on('text', async (ctx) => {
  try {
    await ctx.deleteMessage();
  } catch(e) { /* ignore */ }

  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  
  if (ctx.scene.state.waitingForFabric) {
    const [name, priceStr] = ctx.message.text.split(/ (.*)/s);
    const price = parseFloat(String(priceStr).replace(',', '.'));

    if (!name || !priceStr || isNaN(price) || price <= 0) {
      await safeEdit(ctx, '⚠️ Неверный формат. Введите так: Название Цена (например: "Бязь 150.50")', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_fabrics_list')]] } });
      return;
    }

    const userIdToAssign = catalogType === 'my' ? userId : null;
    const newFabric = await addFabric(name, price, userIdToAssign);
    
    if (newFabric) {
      ctx.scene.state.waitingForFabric = false;
      await showFabricList(ctx, '✅ Ткань добавлена!');
    } else {
      await safeEdit(ctx, '❌ Ошибка при добавлении. Возможно, ткань с таким названием уже существует в этом каталоге.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Назад', 'back_to_fabrics_list')]] } });
    }
  } else if (ctx.scene.state.editing) {
    const { fabricId, field } = ctx.scene.state.editing;
    let fabric = (await loadFabricsData(userId, catalogType)).find(f => f.id === fabricId);
    
    if (fabric) {
      let success = false;
      const userIdToUpdate = catalogType === 'my' ? userId : null;

      if (field === 'name') {
        const newName = ctx.message.text.trim();
        if (!newName) {
          await safeEdit(ctx, '⚠️ Название не может быть пустым.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_fabrics_list')]] } });
          return;
        }
        success = await updateFabric(fabric.id, newName, fabric.price, userIdToUpdate);
      } else if (field === 'price') {
        const newPrice = parseFloat(String(ctx.message.text).replace(',', '.'));
        if (isNaN(newPrice) || newPrice <= 0) {
          await safeEdit(ctx, '⚠️ Цена должна быть числом больше нуля.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_fabrics_list')]] } });
          return;
        }
        success = await updateFabric(fabric.id, fabric.name, newPrice, userIdToUpdate);
      }
      
      if (success) {
        ctx.scene.state.editing = null;
        await showFabricList(ctx, '✅ Данные обновлены!');
      } else {
        await safeEdit(ctx, '❌ Ошибка при обновлении. Возможно, товар с таким названием уже существует в этом каталоге.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Назад', 'back_to_fabrics_list')]] } });
      }
    } else {
      logger.warn(`Ткань с ID ${fabricId} не найдена для редактирования.`);
      await showFabricList(ctx, 'Ткань не найдена. Попробуйте снова.');
      ctx.scene.state.editing = null;
    }
  } else {
    await showFabricList(ctx, 'Пожалуйста, используйте кнопки.');
  }
});

fabricsScene.action('reset_fabrics', async (ctx) => {
  const userId = ctx.from.id;
  await ctx.answerCbQuery('Сброс цен на ткани...');
  const success = await resetFabricsToDefault(userId);

  if (success) {
    await ctx.answerCbQuery('Цены на ткани сброшены до стандартных!', true);
  } else {
    await ctx.answerCbQuery('Ошибка при сбросе цен на ткани.', true);
  }

  await showFabricList(ctx);
});

fabricsScene.on('message', async (ctx) => {
    try {
        await ctx.deleteMessage();
    } catch(e) {/*ignore*/}
    await showFabricList(ctx, 'Пожалуйста, используйте кнопки.');
});

module.exports = { fabricsScene };
