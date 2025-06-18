const { Markup } = require('telegraf');

const getMainMenuKeyboard = (isAdmin = false) => {
  const keyboard = [
    [{ text: '🧮 Калькулятор', callback_data: 'go_calc' }],
    [
      { text: '📦 Ткани', callback_data: 'fabrics_manage' },
      { text: '🔩 Фурнитура', callback_data: 'accessories_manage' }
    ],
    [{ text: '👤 Профиль', callback_data: 'menu_profile' }]
  ];

  if (isAdmin) {
    keyboard.push([{ text: '🛠️ Админ панель', callback_data: 'admin_panel' }]);
  }

  return Markup.inlineKeyboard(keyboard);
};

module.exports = getMainMenuKeyboard; 