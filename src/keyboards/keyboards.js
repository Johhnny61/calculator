const { Markup } = require('telegraf');
const helpers = require('../utils/helpers');
const logger = require('../utils/logger');

const getMainMenuKeyboard = (isAdmin = false) => {
  const buttons = [
    [Markup.button.callback('📈 Рассчитать стоимость', 'go_calc')], // Изменено с 'calculate' на 'go_calc' для соответствия index.js
    [Markup.button.callback('📦 Управление тканями', 'fabrics_manage')], // Теперь доступно всем
    [Markup.button.callback('🔩 Управление фурнитурой', 'accessories_manage')], // Теперь доступно всем
  ];
  if (isAdmin) {
    buttons.push([Markup.button.callback('🛠️ Админ панель', 'admin_panel')]);
  }
  return Markup.inlineKeyboard(buttons);
};

// Функция для категорий
async function categories() {
  try {
    const cats = await helpers.loadCategoriesData(); // Использование асинхронной функции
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
      [Markup.button.callback('⬅️ Назад', 'back_action')],
      [Markup.button.callback('🏠 Главное меню', 'to_menu')]
    ]);
  } catch (error) {
    logger.error('Error loading categories keyboard:', error);
    return Markup.inlineKeyboard([]); // Возвращаем пустую клавиатуру в случае ошибки
  }
}

// Функция для подкатегорий
async function subcategories(categoryName) {
  try {
    const allCategories = await helpers.loadCategoriesData(); // Использование асинхронной функции
    const category = allCategories.find(c => c.name === categoryName);
    if (!category || !category.subcategories) return Markup.inlineKeyboard([]);

    const subcategoryButtons = category.subcategories
      .filter(sub => sub && sub.trim() !== '') // Добавляем проверку на пустые/некорректные имена подкатегорий
      .map(sub => Markup.button.callback(sub, `sub_${sub}`));

    // Изменяем структуру для корректного формирования рядов без 'columns'
    const rows = [];
    for (let i = 0; i < subcategoryButtons.length; i += 2) {
      rows.push(subcategoryButtons.slice(i, i + 2));
    }

    return Markup.inlineKeyboard([
      ...rows,
      [Markup.button.callback('⬅️ Назад к категориям', 'back_to_cat')]
    ]);
  } catch (error) {
    logger.error('Error loading subcategories keyboard:', error);
    return Markup.inlineKeyboard([]);
  }
}

// Функция для тканей
async function fabrics(selectedFabricNames = []) {
  try {
    const allFabrics = await helpers.loadFabricsData(); // Использование асинхронной функции
    const fabricButtons = allFabrics
      .filter(fab => fab.name && fab.name.trim() !== '') // Добавляем проверку на пустые/некорректные имена тканей
      .map(fab => {
        const isSelected = selectedFabricNames.includes(fab.name);
        return Markup.button.callback(`${isSelected ? '✅ ' : ''}${fab.name} (${fab.price} сом/м)`, `toggle_fab_${fab.name}`);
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
async function accessories(selectedAccessoryNames = []) {
  try {
    const allAccessories = await helpers.loadAccessoriesData(); // Использование асинхронной функции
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

module.exports = {
  mainMenu: getMainMenuKeyboard, 
  categories,
  subcategories,
  fabrics,
  accessories,
  backAndMainMenuKeyboard
};

// Новая функция для клавиатуры "Назад" и "Главное меню"
function backAndMainMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('⬅️ Назад', 'back_action')], // Предполагаемая универсальная кнопка "Назад"
    [Markup.button.callback('🏠 Главное меню', 'to_menu')]
  ]);
}