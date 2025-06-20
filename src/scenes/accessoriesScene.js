const { Scenes, Markup } = require('telegraf');
const keyboards = require('../keyboards/keyboards');
const { loadAccessoriesData, addAccessory, updateAccessory, deleteAccessory, resetAccessoriesToDefault, safeEdit } = require('../utils/helpers');
const logger = require('../utils/logger');
const { findUser } = require('../utils/userManagement');

const accessoriesScene = new Scenes.BaseScene('accessoriesScene');

async function showAccessoryList(ctx, successMessage = null) {
  try {
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const catalogType = ctx.scene.state.catalogType || 'my';
    const accessories = await loadAccessoriesData(userId, catalogType);
    let title = catalogType === 'my' ? '🔩 Моя фурнитура' : '🌐 Общая фурнитура';

    if (successMessage) {
      title = `${successMessage}\n\n${title}`;
    }
    
    await safeEdit(ctx, title, accessoriesKeyboard(accessories, catalogType, user.isAdmin));
  } catch (error) {
    logger.error('Ошибка в showAccessoryList:', error);
    await ctx.reply('Произошла ошибка. Попробуйте снова.');
    await ctx.scene.leave();
  }
}

accessoriesScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered accessoriesScene`);
  const catalogType = ctx.scene.state.catalogType || 'my';
  ctx.scene.state.catalogType = catalogType;
  await showAccessoryList(ctx);
});

accessoriesScene.action('back_to_accessories_list', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.editing = null;
  ctx.scene.state.waitingForAccessory = false;
  await showAccessoryList(ctx);
});

const accessoriesKeyboard = (accessories, catalogType, isAdmin) => {
  const buttons = accessories.map(f => Markup.button.callback(`${f.name} - ${f.price} сом`, `edit_accessory_${f.id}`));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  if (catalogType === 'my' || isAdmin) {
    const managementButtons = [];
    managementButtons.push(Markup.button.callback('➕ Добавить', 'add_accessory'));
    if (catalogType === 'my') {
      managementButtons.push(Markup.button.callback('🔄 Сбросить', 'reset_accessories'));
    }
    rows.push(managementButtons);
  }

  rows.push([Markup.button.callback('🔙 Назад', 'back_to_materials_menu')]);
  
  return Markup.inlineKeyboard(rows);
};

accessoriesScene.action('back_to_materials_menu', (ctx) => {
  logger.info(`Клик "Назад": Пользователь @${ctx.from.username} (${ctx.from.id}) из accessoriesScene в materialsScene`);
  ctx.scene.enter('materialsScene');
});

accessoriesScene.action('add_accessory', async (ctx) => {
  await ctx.answerCbQuery();
  const catalogType = ctx.scene.state.catalogType;
  const title = catalogType === 'my' ? `для вашего каталога` : `для общего каталога`;
  await safeEdit(ctx, `✏️ Введите название и цену в формате: "Название 100" ${title}`, { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_accessories_list')]] } });
  ctx.scene.state.waitingForAccessory = true;
});

accessoriesScene.action(/^edit_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  const accessories = await loadAccessoriesData(userId, catalogType);
  const accessory = accessories.find(f => f.id === accessoryId);
  
  if (accessory) {
    const user = await findUser(userId);
    await ctx.answerCbQuery();
    await safeEdit(
      ctx,
      `✏️ Редактирование: ${accessory.name} - ${accessory.price} сом`,
      editAccessoryKeyboard(accessory, catalogType, user.isAdmin)
    );
  } else {
    logger.warn(`Фурнитура с ID ${accessoryId} не найдена для редактирования.`);
    await ctx.answerCbQuery('Фурнитура не найдена. Попробуйте снова.', true);
    await showAccessoryList(ctx);
  }
});

const editAccessoryKeyboard = (accessory, catalogType, isAdmin) => {
  const rows = [];
  if (catalogType === 'my' || isAdmin) {
    rows.push([
      Markup.button.callback('✏️ Название', `change_name_${accessory.id}`),
      Markup.button.callback('💵 Цена', `change_price_${accessory.id}`)
    ]);
    rows.push([Markup.button.callback('❌ Удалить', `delete_accessory_${accessory.id}`)]);
  }
  rows.push([Markup.button.callback('🔙 Назад', 'back_to_accessories_list')]);
  return Markup.inlineKeyboard(rows);
};

accessoriesScene.action(/^change_(name|price)_(\d+)$/, async (ctx) => {
  const field = ctx.match[1];
  const accessoryId = parseInt(ctx.match[2]);
  
  await ctx.answerCbQuery();
  await safeEdit(
    ctx,
    `Введите новое ${field === 'name' ? 'название' : 'цену'} для фурнитуры:`,
    { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_accessories_list')]] } }
  );
  
  ctx.scene.state.editing = { accessoryId, field };
});

accessoriesScene.action(/^delete_accessory_(\d+)$/, async (ctx) => {
  const accessoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  const userIdToDelete = catalogType === 'my' ? userId : null;

  const success = await deleteAccessory(accessoryId, userIdToDelete);
  
  if (success) {
    await ctx.answerCbQuery('✅ Фурнитура удалена!', true);
    await showAccessoryList(ctx);
  } else {
    await ctx.answerCbQuery('❌ Ошибка при удалении. Убедитесь, что вы удаляете из правильного каталога.', true);
  }
});

accessoriesScene.on('text', async (ctx) => {
  try {
    await ctx.deleteMessage();
  } catch(e) { /* ignore */ }

  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.catalogType;
  
  if (ctx.scene.state.waitingForAccessory) {
    const [name, priceStr] = ctx.message.text.split(/ (.*)/s);
    const price = parseFloat(String(priceStr).replace(',', '.'));

    if (!name || !priceStr || isNaN(price) || price <= 0) {
      await safeEdit(ctx, '⚠️ Неверный формат. Введите так: Название Цена (например: "Пуговица 5.50")', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_accessories_list')]] } });
      return;
    }

    const userIdToAssign = catalogType === 'my' ? userId : null;
    const newAccessory = await addAccessory(name, price, userIdToAssign);
    
    if (newAccessory) {
      ctx.scene.state.waitingForAccessory = false;
      await showAccessoryList(ctx, '✅ Фурнитура добавлена!');
    } else {
      await safeEdit(ctx, '❌ Ошибка при добавлении. Возможно, фурнитура с таким названием уже существует в этом каталоге.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Назад', 'back_to_accessories_list')]] } });
    }
  } else if (ctx.scene.state.editing) {
    const { accessoryId, field } = ctx.scene.state.editing;
    let accessory = (await loadAccessoriesData(userId, catalogType)).find(f => f.id === accessoryId);
    
    if (accessory) {
      let success = false;
      const userIdToUpdate = catalogType === 'my' ? userId : null;

      if (field === 'name') {
        const newName = ctx.message.text.trim();
        if (!newName) {
          await safeEdit(ctx, '⚠️ Название не может быть пустым.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_accessories_list')]] } });
          return;
        }
        success = await updateAccessory(accessory.id, newName, accessory.price, userIdToUpdate);
      } else if (field === 'price') {
        const newPrice = parseFloat(String(ctx.message.text).replace(',', '.'));
        if (isNaN(newPrice) || newPrice <= 0) {
          await safeEdit(ctx, '⚠️ Цена должна быть числом больше нуля.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_accessories_list')]] } });
          return;
        }
        success = await updateAccessory(accessory.id, accessory.name, newPrice, userIdToUpdate);
      }
      
      if (success) {
        ctx.scene.state.editing = null;
        await showAccessoryList(ctx, '✅ Данные обновлены!');
      } else {
        await safeEdit(ctx, '❌ Ошибка при обновлении. Возможно, товар с таким названием уже существует в этом каталоге.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Назад', 'back_to_accessories_list')]] } });
      }
    } else {
      logger.warn(`Фурнитура с ID ${accessoryId} не найдена для редактирования.`);
      await showAccessoryList(ctx, 'Фурнитура не найдена. Попробуйте снова.');
      ctx.scene.state.editing = null;
    }
  } else {
    await showAccessoryList(ctx, 'Пожалуйста, используйте кнопки.');
  }
});

accessoriesScene.action('reset_accessories', async (ctx) => {
  const userId = ctx.from.id;
  await ctx.answerCbQuery('Сброс цен на фурнитуру...');
  const success = await resetAccessoriesToDefault(userId);

  if (success) {
    await ctx.answerCbQuery('Цены на фурнитуру сброшены до стандартных!', true);
  } else {
    await ctx.answerCbQuery('Ошибка при сбросе цен на фурнитуру.', true);
  }

  await showAccessoryList(ctx);
});

accessoriesScene.on('message', async (ctx) => {
    try {
        await ctx.deleteMessage();
    } catch(e) {/*ignore*/}
    await showAccessoryList(ctx, 'Пожалуйста, используйте кнопки.');
});

module.exports = { accessoriesScene };