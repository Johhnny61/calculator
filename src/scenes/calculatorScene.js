const { Scenes, Markup } = require('telegraf');
const categories = require('../data/categories');
// const fabrics = require('../data/fabrics'); // Удаляем статический импорт fabrics
const accessories = require('../data/accessories');
const generatePdf = require('../pdfGenerator');
const path = require('path');
const fs = require('fs');
const fsPromises = require('fs').promises;
const getMainMenuKeyboard = require('../keyboards/mainMenuKeyboard');
const { loadUsers, saveUsers } = require('../utils/userManagement');
const ADMIN_ID = parseInt(process.env.ADMIN_ID);
const logger = require('../utils/logger');
const helpers = require('../utils/helpers');
const keyboards = require('../keyboards/keyboards');

let cachedUsers = null; // Переменная для кэширования пользователей

function getCachedUsers() {
  if (!cachedUsers) {
    cachedUsers = loadUsers();
  }
  return cachedUsers;
}

// ====================== 🚀 Scene Setup ======================
const scene = new Scenes.BaseScene('calculator');

// ====================== 📝 Text Handlers ======================
scene.enter(async (ctx) => {
  ctx.session.calc = { _userId: ctx.from.id };
  ctx.scene.state.product = { accessories: [], selectedFabrics: [] };
  
  // Определяем isAdmin для начальной клавиатуры
  const userId = ctx.from.id;
  const users = getCachedUsers();
  const user = users.find(u => u.id === userId);
  const isAdmin = user && user.id === ADMIN_ID;

  // Всегда отправляем новое сообщение при входе в сцену калькулятора
  const msg = await ctx.reply(
    'Введите название заказа (например: Иван худи):',
    keyboards.mainMenu() // Используем только кнопку 'Главное меню' для выхода из сцены
  );
  ctx.scene.state.mainMessage = msg; // Сохраняем новое сообщение

  ctx.scene.state.waitingForName = true;
});

scene.on('text', async (ctx) => {
  // Удаляем предыдущее сообщение об ошибке валидации, если оно было
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации:', e);
    }
  }

  // Обработка ввода названия изделия
  if (ctx.scene.state.waitingForName) {
    ctx.scene.state.product.name = ctx.message.text;
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Выберите категорию:', keyboards.categories());
    ctx.scene.state.waitingForName = false;
    ctx.scene.state.waitingForCategory = true;
  }
  // Обработка ввода расхода ткани
  else if (ctx.scene.state.waitingForFabricAmount) {
    try {
      const amount = helpers.validateInput(ctx, ctx.message.text, 'fabricAmount');
      // Сохраняем общий расход
      ctx.scene.state.product.commonFabricAmount = amount;
      logger.event(ctx.from.id, 'COMMON_FABRIC_AMOUNT_ENTERED', { amount: amount });
      await ctx.deleteMessage();

      // Применяем этот расход ко всем выбранным тканям
      ctx.scene.state.product.selectedFabrics.forEach(f => {
        f.amount = amount;
      });

      // Переходим к выбору фурнитуры
      await helpers.safeEdit(ctx, 'Выберите фурнитуру:', keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name))); // Передаем выбранные аксессуары
      ctx.scene.state.waitingForFabricAmount = false;
      ctx.scene.state.waitingForAccessory = true;
      ctx.scene.state.currentFabricIndex = undefined; // Убеждаемся, что индекс сброшен
    } catch (e) {
      await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
      const errorMsg = await ctx.reply('Введите корректное число (например: 2.5)');
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id; // Сохраняем ID ошибки
    }
  }
  // Обработка ввода количества фурнитуры (для каждого выбранного аксессуара)
  else if (ctx.scene.state.waitingForAccessoryQuantities) {
    try {
      const qty = helpers.validateInput(ctx, ctx.message.text, 'accessoryQty');
      const currentAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
      currentAccessory.qty = qty;
      logger.event(ctx.from.id, 'ACCESSORY_QTY_ENTERED', { accessory: currentAccessory.name, qty: qty });
      await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя

      ctx.scene.state.currentAccessoryIndex++;

      if (ctx.scene.state.currentAccessoryIndex < ctx.scene.state.product.accessories.length) {
        // Если есть еще аксессуары для ввода количества
        const nextAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
        await helpers.safeEdit(ctx, `Введите количество для \"${nextAccessory.name}\":`, keyboards.mainMenu());
      } else {
        // Все количества введены, переходим к стоимости пошива
        await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.mainMenu());
        ctx.scene.state.waitingForAccessoryQuantities = false;
        ctx.scene.state.waitingForSewingCost = true;
        ctx.scene.state.currentAccessoryIndex = undefined;
      }
    } catch (e) {
      await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
      const errorMsg = await ctx.reply('Введите корректное число (например: 3)');
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id; // Сохраняем ID ошибки
    }
  }
  // Обработка ввода стоимости пошива
  else if (ctx.scene.state.waitingForSewingCost) {
    try {
      const cost = helpers.validateInput(ctx, ctx.message.text, 'sewingCost');
      ctx.scene.state.product.sewingCost = cost;
      await ctx.deleteMessage();
      await helpers.safeEdit(ctx, 'Введите маржу в процентах или в сомах:', keyboards.mainMenu());
      ctx.scene.state.waitingForSewingCost = false;
      ctx.scene.state.waitingForMargin = true;
    } catch (e) {
      await ctx.deleteMessage(); // Удаляем некорректный ввод пользователя
      const errorMsg = await ctx.reply('Введите корректную сумму (например: 1000)');
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id; // Сохраняем ID ошибки
    }
  }
  // Обработка ввода маржи
  else if (ctx.scene.state.waitingForMargin) {
    try {
      let marginInput = ctx.message.text.trim();
      let marginValue;
      let marginType;
      let isPercentage = marginInput.endsWith('%');

      if (isPercentage) {
        // Если ввод содержит %, удаляем его и парсим как процент
        marginValue = helpers.validateInput(ctx, marginInput.slice(0, -1), 'marginPercentage');
        marginType = 'percentage';
        if (marginValue < 0 || marginValue > 1000) { // Ограничение на процент маржи
          await ctx.deleteMessage();
          const errorMsg = await ctx.reply('Процент маржи должен быть от 0 до 1000.');
          ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
          return;
        }
      } else {
        // Если ввод не содержит %, парсим как сумму в сомах
        marginValue = helpers.validateInput(ctx, marginInput, 'marginSom');
        marginType = 'som';

        // Не проверяем totalBeforeMargin здесь, это будет сделано в getSummaryText для каждого продукта
        // и не рассчитываем процент здесь, сохраняем как сумму в сомах
      }
      
      ctx.scene.state.product.marginValue = marginValue; // Сохраняем введенное значение
      ctx.scene.state.product.marginType = marginType;   // Сохраняем тип маржи
      await ctx.deleteMessage(); // Удаляем сообщение пользователя с маржой

      // Удаляем сообщение бота с запросом маржи (mainMessage)
      if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
        await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
        ctx.scene.state.mainMessage = undefined; // Очищаем ссылку
      }

      const productsToGeneratePdf = [];

      // Итерация по выбранным тканям для генерации нескольких отчетов и PDF
      for (const fabric of ctx.scene.state.product.selectedFabrics) {
        const productForCalculation = { ...ctx.scene.state.product, fabric: fabric, fabricAmount: fabric.amount };
        
        // 1. Итог расчёта обычным сообщением
        await ctx.reply(getSummaryText(productForCalculation, fabric, fabric.amount), { parse_mode: 'Markdown' });

        productsToGeneratePdf.push(productForCalculation);
      }

      // 2. Единый PDF для всех расчетов
      const pdfDir = path.join(__dirname, '../../pdfs');
      if (!fs.existsSync(pdfDir)) {
        await fsPromises.mkdir(pdfDir, { recursive: true });
      }
      const combinedPdfFileName = `Расчёты ${ctx.scene.state.product.name}.pdf`;
      const outputPath = path.join(pdfDir, combinedPdfFileName);
      
      await generatePdf(productsToGeneratePdf, outputPath);
      await ctx.replyWithDocument({ source: fs.createReadStream(outputPath), filename: combinedPdfFileName });
      setTimeout(() => fs.unlinkSync(outputPath), 10000); // Удаляем файл через 10 секунд

      // 3. Главное меню с кнопками
      const userId = ctx.from.id;
      const users = getCachedUsers();
      const user = users.find(u => u.id === userId);
      const isAdmin = user && user.id === ADMIN_ID;

      const finalMainMenuMsg = await ctx.reply('Главное меню:', getMainMenuKeyboard(isAdmin));
      ctx.session.mainMessage = finalMainMenuMsg; // Обновляем ссылку на главное меню в сессии

      // Очищаем выбранные ткани и расход после завершения
      ctx.scene.state.product.selectedFabrics = [];
      ctx.scene.state.waitingForMargin = false;
    } catch (e) {
      logger.error('Ошибка при обработке маржи:', e);
      await ctx.reply('Введите корректный процент (например: 30)');
    }
  }
});

// ====================== 🔘 Button Handlers ======================
// Навигация "Назад"
const backHandlers = {
  // Возврат к вводу названия изделия
  'back_to_product': async (ctx) => {
    delete ctx.scene.state.product.name;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'product_input' });
    await helpers.safeEdit(ctx, 'Введите название изделия (например: Худи оверсайз):', keyboards.mainMenu());
    ctx.scene.state.waitingForName = true;
  },
  // Возврат к выбору категории
  'back_to_cat': async (ctx) => {
    delete ctx.scene.state.product.category;
    delete ctx.scene.state.product.subcategory;
    delete ctx.scene.state.product.fabric;
    delete ctx.scene.state.product.fabricAmount;
    delete ctx.scene.state.product.accessories;
    delete ctx.scene.state.product.accessoryQty;
    delete ctx.scene.state.product.sewingCost;
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'category_select' });
    await helpers.safeEdit(ctx, 'Выберите категорию:', keyboards.categories());
    ctx.scene.state.waitingForCategory = true;
  },
  // Возврат к выбору подкатегории
  'back_to_subcat': async (ctx) => {
    delete ctx.scene.state.product.subcategory;
    delete ctx.scene.state.product.fabric;
    delete ctx.scene.state.product.fabricAmount;
    delete ctx.scene.state.product.accessories;
    delete ctx.scene.state.product.accessoryQty;
    delete ctx.scene.state.product.sewingCost;
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'subcategory_select' });
    await helpers.safeEdit(ctx, `Категория: ${ctx.scene.state.product.category}\nВыберите подкатегорию:`, keyboards.subcategories(ctx.scene.state.product.category));
    ctx.scene.state.waitingForSubcategory = true;
  },
  // Возврат к выбору ткани
  'back_to_fabric': async (ctx) => {
    ctx.scene.state.product.selectedFabrics = []; // Очищаем выбранные ткани
    delete ctx.scene.state.product.fabricAmount;
    delete ctx.scene.state.product.accessories;
    delete ctx.scene.state.product.accessoryQty;
    delete ctx.scene.state.product.sewingCost;
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'fabric_select' });
    await helpers.safeEdit(ctx, 'Выберите ткань:', keyboards.fabrics());
    ctx.scene.state.waitingForFabric = true;
    ctx.scene.state.currentFabricIndex = undefined; // Сбрасываем индекс
  },
  // Возврат к вводу расхода ткани
  'back_to_fabricAmount': async (ctx) => {
    // Удаляем commonFabricAmount при возврате к его вводу
    delete ctx.scene.state.product.commonFabricAmount;
    ctx.scene.state.product.selectedFabrics.forEach(f => f.amount = 0); // Сбрасываем расход у всех выбранных тканей
    delete ctx.scene.state.product.accessories;
    delete ctx.scene.state.product.accessoryQty;
    delete ctx.scene.state.product.sewingCost;
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'fabric_amount_input' });
    await helpers.safeEdit(ctx, 'Введите общий расход ткани (в метрах) для всех выбранных тканей:', keyboards.mainMenu());
    ctx.scene.state.waitingForFabricAmount = true;
  },
  // Возврат к выбору фурнитуры
  'back_to_accessory': async (ctx) => {
    ctx.scene.state.product.accessories = []; // Очищаем выбранную фурнитуру
    delete ctx.scene.state.product.sewingCost;
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'accessory_select' });
    await helpers.safeEdit(ctx, 'Выберите фурнитуру:', keyboards.accessories()); // Передаем пустой массив, чтобы не было галочек
    ctx.scene.state.waitingForAccessory = true;
    ctx.scene.state.waitingForAccessoryQuantities = false; // Убеждаемся, что это состояние выключено
    ctx.scene.state.currentAccessoryIndex = undefined; // Сбрасываем индекс
  },
  // Возврат к вводу стоимости пошива
  'back_to_sewing': async (ctx) => {
    delete ctx.scene.state.product.sewingCost;
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'sewing_cost_input' });
    await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.mainMenu());
    ctx.scene.state.waitingForSewingCost = true;
  },
  // Возврат к вводу маржи
  'back_to_margin': async (ctx) => {
    delete ctx.scene.state.product.margin;
    logger.event(ctx.from.id, 'NAVIGATION_BACK', { to: 'margin_input' });
    await helpers.safeEdit(ctx, 'Введите маржу (%):', keyboards.mainMenu());
    ctx.scene.state.waitingForMargin = true;
  }
};

// Общий обработчик для кнопок навигации "Назад"
scene.action(/^back_to_/, async (ctx) => {
  const action = ctx.callbackQuery.data;
  if (backHandlers[action]) await backHandlers[action](ctx);
});

// Выход в меню (из калькулятора)
scene.action('to_menu', async (ctx) => {
  logger.event(ctx.from.id, 'SCENE_LEAVE');
  await ctx.answerCbQuery();
  
  // Удаляем сообщение сцены калькулятора, если оно есть
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      ctx.scene.state.mainMessage = undefined; // Очищаем ссылку на сообщение сцены
    } catch (e) {
      logger.warn('Не удалось удалить сообщение сцены калькулятора при выходе в меню:', e);
    }
  }

  // Определяем isAdmin для клавиатуры главного меню
  const userId = ctx.from.id;
  const users = getCachedUsers();
  const user = users.find(u => u.id === userId);
  const isAdmin = user && user.id === ADMIN_ID;

  // Отправляем новое главное меню и обновляем ссылку в сессии
  const newMainMenuMsg = await ctx.reply('Главное меню:', getMainMenuKeyboard(isAdmin)); // Используем isAdmin
  ctx.session.mainMessage = newMainMenuMsg;
  
  ctx.scene.leave();
});

// Функция для итогового текста
function getSummaryText(product, fabricOverride = null, fabricAmountOverride = null) {
  const fabricToUse = fabricOverride || product.fabric;
  const fabricAmountToUse = fabricAmountOverride || product.fabricAmount;

  const fabricCost = fabricAmountToUse * fabricToUse.price;
  
  // Суммируем стоимость всех выбранных аксессуаров
  const accessoryCost = product.accessories.reduce((sum, acc) => sum + (acc.qty * acc.price), 0);

  const sewingCost = product.sewingCost;
  const totalBeforeMargin = fabricCost + accessoryCost + sewingCost;

  let marginAmount;
  let marginDisplay;

  if (product.marginType === 'percentage') {
    // Если маржа задана в процентах
    const marginPercentage = product.marginValue;
    marginAmount = totalBeforeMargin * (marginPercentage / 100);
    marginDisplay = `${marginPercentage}% (${Math.round(marginAmount)} сом)`;
  } else if (product.marginType === 'som') {
    // Если маржа задана в сомах
    marginAmount = product.marginValue;
    const marginPercentage = (totalBeforeMargin === 0) ? 0 : (marginAmount / totalBeforeMargin) * 100;
    marginDisplay = `${Math.round(marginAmount)} сом (${marginPercentage.toFixed(2)}%)`;
  } else {
    // Дефолтное значение или ошибка
    marginAmount = 0;
    marginDisplay = '0%';
  }

  const total = totalBeforeMargin + marginAmount;

  let accessoriesSummary = '';
  if (product.accessories && product.accessories.length > 0) {
    accessoriesSummary = product.accessories.map(acc => 
      `│ 🔩 *Фурнитура:* ${acc.name} × ${acc.qty}шт = ${acc.qty * acc.price} сом`
    ).join('\n');
  }

  return `🧾 *Расчёт изделия:*
┌─────────────────────────────
│ 👕 *Изделие:* ${product.name}
│ 📂 *Категория:* ${product.category} > ${product.subcategory}
│ 🧵 *Ткань:* ${fabricToUse.name} × ${fabricAmountToUse}м = ${fabricCost} сом
${accessoriesSummary ? `${accessoriesSummary}\n` : ''}│ ✂️ *Пошив:* ${sewingCost} сом
│ 📈 *Маржа:* ${marginDisplay}
└─────────────────────────────
💰 *Итого:* ${Math.round(total)} сом`;
}

// Кнопки выбора категории
scene.action(/^cat_(.+)/, (ctx) => {
  ctx.scene.state.product.category = ctx.match[1];
  logger.event(ctx.from.id, 'CATEGORY_SELECTED', { category: ctx.match[1] });
  helpers.safeEdit(ctx, `Категория: ${ctx.match[1]}\nВыберите подкатегорию:`, keyboards.subcategories(ctx.match[1]));
  ctx.scene.state.waitingForCategory = false;
  ctx.scene.state.waitingForSubcategory = true;
});

// Кнопки выбора подкатегории
scene.action(/^sub_(.+)/, async (ctx) => {
  ctx.scene.state.product.subcategory = ctx.match[1];
  logger.event(ctx.from.id, 'SUBCATEGORY_SELECTED', { subcategory: ctx.match[1] });
  // Передаем текущие выбранные ткани для отображения галочек
  await helpers.safeEdit(ctx, 'Выберите ткань:', keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
  ctx.scene.state.waitingForSubcategory = false;
  ctx.scene.state.waitingForFabric = true;
});

// Новые обработчики для выбора нескольких тканей
// Обработчик для переключения выбора одной ткани
scene.action(/^toggle_fab_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const fabricName = ctx.match[1];
  const fabricsData = helpers.loadFabricsData(); // Динамическая загрузка тканей
  const fabric = fabricsData.find(f => f.name === fabricName);

  if (!fabric) {
    logger.warn('Выбрана неизвестная ткань', { fabricName: fabricName });
    await helpers.safeEdit(ctx, 'Неизвестная ткань. Попробуйте еще раз:', keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
    return;
  }

  let selectedFabrics = ctx.scene.state.product.selectedFabrics || [];
  const existingIndex = selectedFabrics.findIndex(f => f.name === fabricName);

  if (existingIndex !== -1) {
    // Ткань уже выбрана, убираем ее из выбора
    selectedFabrics.splice(existingIndex, 1);
    logger.event(ctx.from.id, 'FABRIC_DESELECTED', { fabric: fabricName });
  } else {
    // Ткань не выбрана, добавляем ее
    selectedFabrics.push({ ...fabric, amount: 0 }); // Инициализируем amount: 0
    logger.event(ctx.from.id, 'FABRIC_SELECTED', { fabric: fabricName });
  }

  ctx.scene.state.product.selectedFabrics = selectedFabrics;
  await helpers.safeEdit(ctx, 'Выберите ткань:', keyboards.fabrics(selectedFabrics.map(f => f.name)));
});

// Обработчик для кнопки 'Выбрать все ткани'
scene.action('select_all_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  const fabricsData = helpers.loadFabricsData(); // Динамическая загрузка тканей
  ctx.scene.state.product.selectedFabrics = fabricsData.map(f => ({ ...f, amount: 0 }));
  logger.event(ctx.from.id, 'ALL_FABRICS_SELECTED');
  await helpers.safeEdit(ctx, 'Выберите ткань:', keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
});

// Обработчик для кнопки 'Отменить выбор'
scene.action('deselect_all_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.product.selectedFabrics = [];
  logger.event(ctx.from.id, 'ALL_FABRICS_DESELECTED');
  await helpers.safeEdit(ctx, 'Выберите ткань:', keyboards.fabrics());
});

// Обработчик для кнопки 'Завершить выбор ткани'
scene.action('done_selecting_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  if (!ctx.scene.state.product.selectedFabrics || ctx.scene.state.product.selectedFabrics.length === 0) {
    await helpers.safeEdit(ctx, 'Пожалуйста, выберите хотя бы одну ткань.', keyboards.fabrics());
    return;
  }

  ctx.scene.state.waitingForFabric = false;
  ctx.scene.state.waitingForFabricAmount = true;
  // Удаляем ctx.scene.state.currentFabricIndex, так как расход будет вводиться один раз
  // ctx.scene.state.currentFabricIndex = 0; 

  // Запрашиваем один общий расход для всех выбранных тканей
  await helpers.safeEdit(ctx, 'Введите общий расход ткани (в метрах) для всех выбранных тканей:', keyboards.mainMenu());
});

// Новый обработчик для переключения выбора фурнитуры
scene.action(/^toggle_acc_(.+)/, async (ctx) => {
  await ctx.answerCbQuery();
  const accessoryName = ctx.match[1];
  const accessory = accessories.find(a => a.name === accessoryName);

  if (!accessory) {
    logger.warn('Выбрана неизвестная фурнитура', { accessoryName: accessoryName });
    await helpers.safeEdit(ctx, 'Неизвестная фурнитура. Попробуйте еще раз:', keyboards.accessories(ctx.scene.state.product.accessories.map(a => a.name)));
    return;
  }

  let selectedAccessories = ctx.scene.state.product.accessories || [];
  const existingIndex = selectedAccessories.findIndex(a => a.name === accessoryName);

  if (existingIndex !== -1) {
    // Фурнитура уже выбрана, убираем ее из выбора
    selectedAccessories.splice(existingIndex, 1);
    logger.event(ctx.from.id, 'ACCESSORY_DESELECTED', { accessory: accessoryName });
  } else {
    // Фурнитура не выбрана, добавляем ее
    selectedAccessories.push({ ...accessory, qty: 0 }); // Инициализируем qty: 0
    logger.event(ctx.from.id, 'ACCESSORY_ADDED', { accessory: accessoryName });
  }

  ctx.scene.state.product.accessories = selectedAccessories;
  await helpers.safeEdit(ctx, 'Выберите фурнитуру:', keyboards.accessories(selectedAccessories.map(a => a.name)));
});

// Новый обработчик для кнопки 'Завершить выбор'
scene.action('done_selecting_accessories', async (ctx) => {
  logger.event(ctx.from.id, 'DONE_SELECTING_ACCESSORIES', { accessoriesCount: ctx.scene.state.product.accessories.length });

  if (ctx.scene.state.product.accessories.length > 0) {
    ctx.scene.state.waitingForAccessory = false;
    ctx.scene.state.waitingForAccessoryQuantities = true;
    ctx.scene.state.currentAccessoryIndex = 0; // Начинаем с первой фурнитуры

    const firstAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
    await helpers.safeEdit(ctx, `Введите количество для \"${firstAccessory.name}\":`, keyboards.mainMenu());
  } else {
    await helpers.safeEdit(ctx, 'Вы не выбрали ни одной фурнитуры. Выберите фурнитуру:', keyboards.accessories(ctx.scene.state.product.accessories.map(a => a.name))); // Передаем пустой массив, чтобы обновить клавиатуру
    ctx.scene.state.waitingForAccessory = true; // Остаемся на экране выбора фурнитуры
  }
});

module.exports = scene;