const { Markup } = require('telegraf');
const categories = require('../data/categories');
// const fabrics = require('../data/fabrics'); // Удаляем статический импорт fabrics
const accessories = require('../data/accessories');
const helpers = require('../utils/helpers'); // Добавляем импорт helpers

const keyboards = {
  mainMenu: () => Markup.inlineKeyboard([[Markup.button.callback('🏠 Главное меню', 'to_menu')]]),

  categories: () => Markup.inlineKeyboard([
    ...Object.keys(categories).map(cat => [Markup.button.callback(cat, `cat_${cat}`)]),
    [Markup.button.callback('🏠 Главное меню', 'to_menu')]
  ]),

  subcategories: (cat) => Markup.inlineKeyboard([
    ...categories[cat].map(sub => [Markup.button.callback(sub, `sub_${sub}`)]),
    [
      Markup.button.callback('⬅️ Назад', 'back_to_product'),
      Markup.button.callback('🏠 Главное меню', 'to_menu')
    ]
  ]),

  fabrics: (selectedFabricNames = []) => {
    const fabricsData = helpers.loadFabricsData(); // Динамическая загрузка тканей
    const fabricButtons = fabricsData.map(f => {
      const isSelected = selectedFabricNames.includes(f.name);
      const text = isSelected ? `✅ ${f.name} (${f.price} сом)` : `${f.name} (${f.price} сом)`;
      return [Markup.button.callback(text, `toggle_fab_${f.name}`)];
    });

    return Markup.inlineKeyboard([
      ...fabricButtons,
      [
        Markup.button.callback('✅ Выбрать все ткани', 'select_all_fabrics'),
        Markup.button.callback('❌ Отменить выбор', 'deselect_all_fabrics')
      ],
      [Markup.button.callback('➡️ Завершить выбор ткани', 'done_selecting_fabrics')],
      [
        Markup.button.callback('⬅️ Назад', 'back_to_subcat'),
        Markup.button.callback('🏠 Главное меню', 'to_menu')
      ]
    ]);
  },

  accessories: (selectedAccessoryNames = []) => {
    const accessoryButtons = accessories.map(a => {
      const isSelected = selectedAccessoryNames.includes(a.name);
      const text = isSelected ? `✅ ${a.name} (${a.price} сом)` : `${a.name} (${a.price} сом)`;
      return [Markup.button.callback(text, `toggle_acc_${a.name}`)];
    });

    return Markup.inlineKeyboard([
      ...accessoryButtons,
      [
        Markup.button.callback('➡️ Завершить выбор', 'done_selecting_accessories'),
      ],
      [
        Markup.button.callback('⬅️ Назад', 'back_to_fabricAmount'),
        Markup.button.callback('🏠 Главное меню', 'to_menu')
      ]
    ]);
  }
};

module.exports = keyboards; 