const { Markup } = require('telegraf');
const helpers = require('../utils/helpers');
const logger = require('../utils/logger');

async function mainMenu(isAdmin = false) {
  const buttons = [
    [Markup.button.callback('📈 Рассчитать стоимость', 'go_calc')],
    [
      Markup.button.callback('👤 Профиль', 'profile'),
      Markup.button.callback('🗂️ Мои каталоги', 'my_catalogs')
    ]
  ];

  if (isAdmin) {
    buttons.push([Markup.button.callback('🛠️ Админ панель', 'admin_panel')]);
  }

  buttons.push([Markup.button.callback('🤷🏻‍♀️ Как пользоваться?', 'how_to_use')]);
  buttons.push([Markup.button.callback('🆘 Поддержка', 'support')]);

  return Markup.inlineKeyboard(buttons);
}

function profileMenu() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('✏️ Имя', 'edit_name'),
      Markup.button.callback('🖼️ Фото', 'edit_photo'),
    ],
    [
      Markup.button.callback('◀️ Назад', 'back_to_main_menu'),
    ],
  ]);
}

function getCalculatorCatalogChoiceKeyboard(materialType) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('Мой каталог', `calc_catalog_my_${materialType}`),
      Markup.button.callback('Общий каталог', `calc_catalog_global_${materialType}`),
    ],
    [Markup.button.callback('⬅️ Назад', `back_to_subcat`)] // Возврат к выбору подкатегории
  ]);
}

function getCalculatorCategoryCatalogChoiceKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('Мой каталог', 'calc_catalog_my_category'),
      Markup.button.callback('Общий каталог', 'calc_catalog_global_category'),
    ],
    [Markup.button.callback('⬅️ Назад', 'back_action')] // Возврат к описанию/характеристикам
  ]);
}

function getBackKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅️ Назад', 'back_action')]
  ]);
}

// Функция для категорий
async function categories(userId, catalogType) {
  try {
    const cats = await helpers.loadCategoriesData(userId, catalogType); // Использование асинхронной функции с userId и catalogType
    const categoryButtons = cats
      .filter(cat => cat.name && cat.name.trim() !== '') // Добавляем проверку на пустые/некорректные имена
      .map(cat => Markup.button.callback(cat.name, `cat_${cat.name}`));

    // Изменяем структуру для корректного формирования рядов без 'columns'
    const rows = [];
    for (let i = 0; i < categoryButtons.length; i += 2) {
      rows.push(categoryButtons.slice(i, i + 2));
    }

    return Markup.inlineKeyboard([
      ...rows,
      [Markup.button.callback('⬅️ Назад', 'back_to_category_catalog_choice')], // Изменено на возврат к выбору каталога категорий
      [Markup.button.callback('🏠 Главное меню', 'to_menu')]
    ]);
  } catch (error) {
    logger.error('Error loading categories keyboard:', error);
    return Markup.inlineKeyboard([]); // Возвращаем пустую клавиатуру в случае ошибки
  }
}

// Функция для подкатегорий
async function subcategories(categoryName, userId, catalogType) {
  try {
    const allCategories = await helpers.loadCategoriesData(userId, catalogType); // Использование асинхронной функции с userId и catalogType
    const category = allCategories.find(c => c.name === categoryName);
    if (!category || !category.subcategories) return Markup.inlineKeyboard([]);

    const subcategoryButtons = category.subcategories
      .filter(sub => sub && sub.name && sub.name.trim() !== '') // Добавляем проверку на пустые/некорректные имена подкатегорий
      .map(sub => Markup.button.callback(sub.name, `sub_${sub.id}`));

    // Изменяем структуру для корректного формирования рядов без 'columns'
    const rows = [];
    for (let i = 0; i < subcategoryButtons.length; i += 2) {
      rows.push(subcategoryButtons.slice(i, i + 2));
    }

    return Markup.inlineKeyboard([
      ...rows,
      [Markup.button.callback('⬅️ Назад к категориям', 'back_to_cat')] // Возврат к выбору категорий
    ]);
  } catch (error) {
    logger.error('Error loading subcategories keyboard:', error);
    return Markup.inlineKeyboard([]);
  }
}

// Функция для тканей
async function fabrics(selectedFabricNames = [], userId, catalogType = 'all') {
  try {
    const allFabrics = await helpers.loadFabricsData(userId, catalogType);
    const fabricButtons = allFabrics
      .filter(fab => fab.name && fab.name.trim() !== '') // Добавляем проверку на пустые/некорректные имена тканей
      .map(fab => {
        const isSelected = selectedFabricNames.includes(fab.name);
        return Markup.button.callback(`${isSelected ? '✅ ' : ''}${fab.name} (${fab.price} $/м)`, `toggle_fab_${fab.name}`);
      });

    // Изменяем структуру для корректного формирования рядов без 'columns'
    const rows = [];
    for (let i = 0; i < fabricButtons.length; i += 2) {
      rows.push(fabricButtons.slice(i, i + 2));
    }

    return Markup.inlineKeyboard([
      ...rows,
      [Markup.button.callback('✅ Выбрать все', 'select_all_fabrics'), Markup.button.callback('❌ Отменить выбор', 'deselect_all_fabrics')],
      [Markup.button.callback('➡️ Завершить выбор', 'done_selecting_fabrics')],
      [Markup.button.callback('⬅️ Назад к подкатегориям', 'back_to_subcat')]
    ]);
  } catch (error) {
    logger.error('Error loading fabrics keyboard:', error);
    return Markup.inlineKeyboard([]);
  }
}

// Функция для фурнитуры
async function accessories(selectedAccessoryNames = [], userId, catalogType = 'all') {
  try {
    const allAccessories = await helpers.loadAccessoriesData(userId, catalogType);
    const accessoryButtons = allAccessories
      .filter(acc => acc.name && acc.name.trim() !== '') // Добавляем проверку на пустые/некорректные имена фурнитуры
      .map(acc => {
        const isSelected = selectedAccessoryNames.includes(acc.name);
        return Markup.button.callback(`${isSelected ? '✅ ' : ''}${acc.name} (${acc.price} сом/шт)`, `toggle_acc_${acc.name}`);
      });

    // Изменяем структуру для корректного формирования рядов без 'columns'
    const rows = [];
    for (let i = 0; i < accessoryButtons.length; i += 2) {
      rows.push(accessoryButtons.slice(i, i + 2));
    }

    return Markup.inlineKeyboard([
      ...rows,
      [Markup.button.callback('➡️ Завершить выбор', 'done_selecting_accessories')],
      [Markup.button.callback('⬅️ Назад к расходу ткани', 'back_to_fabricAmount')]
    ]);
  } catch (error) {
    logger.error('Error loading accessories keyboard:', error);
    return Markup.inlineKeyboard([]);
  }
}

function materialsMenu() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('Мои ткани', 'manage_my_fabrics'),
      Markup.button.callback('Общие ткани', 'manage_global_fabrics'),
    ],
    [
      Markup.button.callback('Моя фурнитура', 'manage_my_accessories'),
      Markup.button.callback('Общая фурнитура', 'manage_global_accessories'),
    ],
    [
      Markup.button.callback('Мои категории', 'manage_my_categories'),
      Markup.button.callback('Общие категории', 'manage_global_categories'),
    ],
    [Markup.button.callback('◀️ Назад', 'back_to_main_menu')],
  ]);
}

async function usdRateManagement(currentRate) {
  // ... existing code ...
  // ... existing code ...
}

function getPhotosKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('✅ Готово', 'done_adding_photos')],
    [Markup.button.callback('➡️ Пропустить', 'skip_adding_photos')],
    [Markup.button.callback('⬅️ Назад', 'back_action')]
  ]);
}

module.exports = {
  mainMenu,
  categories,
  subcategories,
  fabrics,
  accessories,
  getCalculatorCatalogChoiceKeyboard,
  getCalculatorCategoryCatalogChoiceKeyboard,
  getBackKeyboard,
  profileMenu,
  materialsMenu,
  getPhotosKeyboard,
};