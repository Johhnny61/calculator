const { Scenes, Markup } = require('telegraf');
const { loadCategoriesData, addCategory, updateCategory, deleteCategory, addSubcategory, updateSubcategory, deleteSubcategory, safeEdit } = require('../utils/helpers');
const { findUser } = require('../utils/userManagement');
const logger = require('../utils/logger');

const categoriesScene = new Scenes.BaseScene('categoriesScene');

async function showCategoryList(ctx, successMessage = null) {
  try {
    const userId = ctx.from.id;
    const catalogType = ctx.scene.state.catalogType || 'my';
    const categories = await loadCategoriesData(userId, catalogType);
    let title = catalogType === 'my' ? '📂 Мои категории' : '🌐 Общие категории';
    if (successMessage) {
      title = `${successMessage}\n\n${title}`;
    }
    await safeEdit(ctx, title, categoriesKeyboard(categories, catalogType));
  } catch (error) {
    logger.error('Ошибка в showCategoryList:', error);
    await ctx.reply('Произошла ошибка. Попробуйте снова.');
    await ctx.scene.leave();
  }
}

function categoriesKeyboard(categories, catalogType) {
  const buttons = categories.map(cat => Markup.button.callback(cat.name, `view_subcategories_${cat.id}`));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }
  if (catalogType === 'my') {
    rows.push([
      Markup.button.callback('➕ Добавить категорию', 'add_category'),
      // Markup.button.callback('🔄 Сбросить', 'reset_categories'), // Закомментирована кнопка сброса
    ]);
  }
  rows.push([Markup.button.callback('🔙 Назад', 'back_to_materials_menu')]);
  return Markup.inlineKeyboard(rows);
}

async function showSubcategoryList(ctx, categoryId, successMessage = null) {
  try {
    const userId = ctx.from.id;
    const catalogType = ctx.scene.state.catalogType || 'my';
    const allCategories = await loadCategoriesData(userId, catalogType);
    const category = allCategories.find(cat => cat.id === categoryId);

    if (!category) {
      await safeEdit(ctx, '❌ Категория не найдена. Пожалуйста, попробуйте снова.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Назад', 'back_to_categories_list')]] } });
      return;
    }

    ctx.scene.state.currentCategoryId = categoryId;

    let title = `Подкатегории для "${category.name}":`;
    if (successMessage) {
      title = `${successMessage}\n\n${title}`;
    }

    await safeEdit(ctx, title, subcategoriesDisplayKeyboard(category.subcategories, categoryId, catalogType));
  } catch (error) {
    logger.error('Ошибка в showSubcategoryList:', error);
    await ctx.reply('Произошла ошибка. Попробуйте снова.');
    await ctx.scene.leave();
  }
}

function subcategoriesDisplayKeyboard(subcategories, categoryId, catalogType) {
  const buttons = subcategories.map(sub => Markup.button.callback(sub.name, `manage_subcategory_${sub.id}`));
  
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  if (catalogType === 'my') {
    rows.push([
      Markup.button.callback('➕ Добавить подкатегорию', `add_subcategory_to_${categoryId}`),
      Markup.button.callback('🗑️ Удалить категорию', `confirm_delete_category_${categoryId}`),
    ]);
  }
  
  rows.push([Markup.button.callback('🔙 Назад к категориям', 'back_to_categories_list')]);

  return Markup.inlineKeyboard(rows);
}

categoriesScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered categoriesScene`);
  const catalogType = ctx.scene.state.catalogType || 'my';
  ctx.scene.state.catalogType = catalogType;
  await showCategoryList(ctx);
});

categoriesScene.action('switch_my', async (ctx) => {
  ctx.scene.state.catalogType = 'my';
  await showCategoryList(ctx);
});
categoriesScene.action('switch_global', async (ctx) => {
  ctx.scene.state.catalogType = 'global';
  await showCategoryList(ctx);
});
categoriesScene.action('back_to_materials_menu', (ctx) => {
  ctx.scene.enter('materialsScene');
});

categoriesScene.action('add_category', async (ctx) => {
  await ctx.answerCbQuery();
  await safeEdit(ctx, '✏️ Введите название новой категории:', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'cancel_add_category')]] } });
  ctx.scene.state.waitingForCategory = true;
});
categoriesScene.action('cancel_add_category', async (ctx) => {
  ctx.scene.state.waitingForCategory = false;
  await showCategoryList(ctx);
});

categoriesScene.action(/^view_subcategories_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  await showSubcategoryList(ctx, categoryId);
});

categoriesScene.action('back_to_categories_list', async (ctx) => {
  ctx.scene.state.editingCategoryId = null;
  ctx.scene.state.currentCategoryId = null;
  await showCategoryList(ctx);
});

categoriesScene.action(/^edit_category_name_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  await safeEdit(ctx, 'Введите новое название категории:', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_categories_list')]] } });
  ctx.scene.state.editingCategoryName = categoryId;
});

categoriesScene.action(/^delete_category_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const success = await deleteCategory(categoryId, userId);
  if (success) {
    await ctx.answerCbQuery('✅ Категория удалена!', true);
    await showCategoryList(ctx, '✅ Категория удалена!');
  } else {
    await ctx.answerCbQuery('❌ Ошибка при удалении категории.', true);
  }
});

categoriesScene.action(/^add_subcategory_to_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  await safeEdit(ctx, 'Введите название новой подкатегории:', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_subcategories_display')]] } });
  ctx.scene.state.addingSubcategoryTo = categoryId;
});

categoriesScene.action('back_to_subcategories_display', async (ctx) => {
  ctx.scene.state.addingSubcategoryTo = null;
  await showSubcategoryList(ctx, ctx.scene.state.currentCategoryId);
});

categoriesScene.action(/^manage_subcategory_(\d+)$/, async (ctx) => {
  const subcategoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const categoryId = ctx.scene.state.currentCategoryId;
  const allCategories = await loadCategoriesData(userId, ctx.scene.state.catalogType || 'my');
  const category = allCategories.find(cat => cat.id === categoryId);

  if (category) {
    const subcategory = category.subcategories.find(sub => sub.id === subcategoryId);
    if (subcategory) {
      ctx.scene.state.editingSubcategoryId = subcategoryId;
      await ctx.answerCbQuery();
      await safeEdit(ctx, `Управление подкатегорией "${subcategory.name}":`, subcategoryManageKeyboard(subcategoryId));
    } else {
      await ctx.answerCbQuery('Подкатегория не найдена.', true);
      await showSubcategoryList(ctx, categoryId);
    }
  } else {
    await ctx.answerCbQuery('Категория не найдена.', true);
    await showCategoryList(ctx);
  }
});

function subcategoryManageKeyboard(subcategoryId) {
  return Markup.inlineKeyboard([
    [Markup.button.callback('✏️ Изменить название', `edit_subcategory_name_${subcategoryId}`)],
    [Markup.button.callback('🗑️ Удалить подкатегорию', `delete_subcategory_${subcategoryId}`)],
    [Markup.button.callback('🔙 Назад к подкатегориям', 'back_to_subcategories_display')]
  ]);
}

categoriesScene.action(/^edit_subcategory_name_(\d+)$/, async (ctx) => {
  const subcategoryId = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  await safeEdit(ctx, 'Введите новое название подкатегории:', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_subcategories_display')]] } });
  ctx.scene.state.waitingForSubcategoryNameEditId = subcategoryId;
});

categoriesScene.action(/^delete_subcategory_(\d+)$/, async (ctx) => {
  const subcategoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const success = await deleteSubcategory(subcategoryId, userId);
  if (success) {
    await ctx.answerCbQuery('✅ Подкатегория удалена!', true);
    await showSubcategoryList(ctx, ctx.scene.state.currentCategoryId, '✅ Подкатегория удалена!');
  } else {
    await ctx.answerCbQuery('❌ Ошибка при удалении подкатегории.', true);
  }
});

categoriesScene.action(/^confirm_delete_category_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const allCategories = await loadCategoriesData(userId, ctx.scene.state.catalogType || 'my');
  const category = allCategories.find(cat => cat.id === categoryId);
  
  if (category) {
    await ctx.answerCbQuery();
    await safeEdit(ctx,
      `Вы точно хотите удалить категорию "${category.name}"?\n\n⚠️ *Все подкатегории тоже будут удалены безвозвратно\!*`,
      Markup.inlineKeyboard([
        [Markup.button.callback('✅ Да, удалить', `execute_delete_category_${categoryId}`)],
        [Markup.button.callback('❌ Нет, отмена', `cancel_delete_category_${categoryId}`)]
      ])
    );
  } else {
    await ctx.answerCbQuery('Категория не найдена.', true);
    await showCategoryList(ctx);
  }
});

categoriesScene.action(/^execute_delete_category_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const success = await deleteCategory(categoryId, userId);
  if (success) {
    await ctx.answerCbQuery('✅ Категория и ее подкатегории удалены!', true);
    await showCategoryList(ctx, '✅ Категория и ее подкатегории удалены!');
  } else {
    await ctx.answerCbQuery('❌ Ошибка при удалении категории.', true);
  }
});

categoriesScene.action(/^cancel_delete_category_(\d+)$/, async (ctx) => {
  const categoryId = parseInt(ctx.match[1]);
  await ctx.answerCbQuery();
  await showSubcategoryList(ctx, categoryId, 'Отмена удаления категории.');
});

categoriesScene.on('text', async (ctx) => {
  const userId = ctx.from.id;
  if (ctx.scene.state.waitingForCategory) {
    const name = ctx.message.text.trim();
    if (!name) {
      await safeEdit(ctx, '⚠️ Название не может быть пустым. Введите, например: "Верхняя одежда"', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'cancel_add_category')]] } });
      return;
    }
    const newCat = await addCategory(name, userId);
    if (newCat) {
      ctx.scene.state.waitingForCategory = false;
      await showCategoryList(ctx, '✅ Категория добавлена!');
    } else {
      await safeEdit(ctx, '❌ Ошибка при добавлении. Возможно, категория с таким названием уже существует.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'cancel_add_category')]] } });
    }
  } else if (ctx.scene.state.editingCategoryName) {
    const name = ctx.message.text.trim();
    if (!name) {
      await safeEdit(ctx, '⚠️ Название не может быть пустым. Введите, например: "Верхняя одежда"', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_categories_list')]] } });
      return;
    }
    const success = await updateCategory(ctx.scene.state.editingCategoryName, name, userId);
    if (success) {
      ctx.scene.state.editingCategoryName = null;
      await showCategoryList(ctx, '✅ Категория обновлена!');
    } else {
      await safeEdit(ctx, '❌ Ошибка при обновлении. Возможно, категория с таким названием уже существует.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_categories_list')]] } });
    }
  } else if (ctx.scene.state.addingSubcategoryTo) {
    const name = ctx.message.text.trim();
    if (!name) {
      await safeEdit(ctx, '⚠️ Название не может быть пустым. Введите, например: "Футболки"', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_subcategories_display')]] } });
      return;
    }
    const newSub = await addSubcategory(name, ctx.scene.state.addingSubcategoryTo, userId);
    if (newSub) {
      ctx.scene.state.addingSubcategoryTo = null;
      await showSubcategoryList(ctx, ctx.scene.state.currentCategoryId, '✅ Подкатегория добавлена!');
    } else {
      await safeEdit(ctx, '❌ Ошибка при добавлении подкатегории. Возможно, подкатегория с таким названием уже существует в этой категории.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_subcategories_display')]] } });
    }
  } else if (ctx.scene.state.waitingForSubcategoryNameEditId) {
    const name = ctx.message.text.trim();
    if (!name) {
      await safeEdit(ctx, '⚠️ Название не может быть пустым. Введите, например: "Шорты"', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_subcategories_display')]] } });
      return;
    }
    const success = await updateSubcategory(ctx.scene.state.waitingForSubcategoryNameEditId, name, userId);
    if (success) {
      ctx.scene.state.waitingForSubcategoryNameEditId = null;
      await showSubcategoryList(ctx, ctx.scene.state.currentCategoryId, '✅ Подкатегория обновлена!');
    } else {
      await safeEdit(ctx, '❌ Ошибка при обновлении подкатегории. Возможно, подкатегория с таким названием уже существует в этой категории.', { reply_markup: { inline_keyboard: [[Markup.button.callback('🔙 Отмена', 'back_to_subcategories_display')]] } });
    }
  }
});

module.exports = { categoriesScene }; 