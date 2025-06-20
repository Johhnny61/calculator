const { Scenes, Markup } = require('telegraf');
const generatePdf = require('../pdfGenerator');
const path = require('path');
const fs = require('fs');
const fsPromises = require('fs').promises;
const { findUser } = require('../utils/userManagement');
const logger = require('../utils/logger');
const helpers = require('../utils/helpers');
const keyboards = require('../keyboards/keyboards');

const ADMIN_ID = parseInt(process.env.ADMIN_ID);

const calculatorScene = new Scenes.BaseScene('calculatorScene');

calculatorScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered calculatorScene`);
  ctx.session.calc = { _userId: ctx.from.id };
  ctx.scene.state.product = { accessories: [], selectedFabrics: [] };
  
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;

  await helpers.safeEdit(ctx,
    'Введите название заказа (например: Иван худи):',
    keyboards.getBackKeyboard()
  );

  ctx.scene.state.waitingForName = true;
});

calculatorScene.on('text', async (ctx) => {
  if (ctx.scene.state.lastValidationErrorMessageId) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.lastValidationErrorMessageId);
      ctx.scene.state.lastValidationErrorMessageId = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение об ошибке валидации:', e);
    }
  }

  if (ctx.scene.state.waitingForName) {
    ctx.scene.state.product.name = ctx.message.text;
    logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered order name: "${ctx.message.text}"`);
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Введите имя заказчика (например: Иван):', keyboards.getBackKeyboard());
    ctx.scene.state.waitingForName = false;
    ctx.scene.state.waitingForCustomerName = true;
  }
  else if (ctx.scene.state.waitingForCustomerName) {
    ctx.scene.state.product.customerName = ctx.message.text;
    logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered customer name: "${ctx.message.text}"`);
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
    ctx.scene.state.waitingForCustomerName = false;
    ctx.scene.state.waitingForCategory = true;
  }
  else if (ctx.scene.state.waitingForFabricAmount) {
    try {
      const amount = helpers.validateInput(ctx, ctx.message.text, 'fabricAmount');
      ctx.scene.state.product.commonFabricAmount = amount;
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered fabric amount: ${amount}`);
      logger.event(ctx.from.id, 'COMMON_FABRIC_AMOUNT_ENTERED', { amount: amount });
      await ctx.deleteMessage();

      ctx.scene.state.product.selectedFabrics.forEach(f => {
        f.amount = amount;
      });

      await helpers.safeEdit(ctx, 'Выберите каталог фурнитуры:', keyboards.getCalculatorCatalogChoiceKeyboard('accessory'));
      ctx.scene.state.waitingForFabricAmount = false;
      ctx.scene.state.waitingForAccessory = true;
      ctx.scene.state.currentFabricIndex = undefined;
    } catch (e) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, 'Введите корректное число (например: 2.5)', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForAccessoryQuantities) {
    try {
      const qty = helpers.validateInput(ctx, ctx.message.text, 'accessoryQty');
      const currentAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
      currentAccessory.qty = qty;
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered quantity for "${currentAccessory.name}": ${qty}`);
      logger.event(ctx.from.id, 'ACCESSORY_QTY_ENTERED', { accessory: currentAccessory.name, qty: qty });
      await ctx.deleteMessage();

      ctx.scene.state.currentAccessoryIndex++;

      if (ctx.scene.state.currentAccessoryIndex < ctx.scene.state.product.accessories.length) {
        const nextAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
        await helpers.safeEdit(ctx, `Введите количество для "${nextAccessory.name}":`, keyboards.getBackKeyboard());
      } else {
        await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.getBackKeyboard());
        ctx.scene.state.waitingForAccessoryQuantities = false;
        ctx.scene.state.waitingForSewingCost = true;
        ctx.scene.state.currentAccessoryIndex = undefined;
      }
    } catch (e) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, 'Введите корректное число (например: 3)', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForSewingCost) {
    try {
      const cost = helpers.validateInput(ctx, ctx.message.text, 'sewingCost');
      ctx.scene.state.product.sewingCost = cost;
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered sewing cost: ${cost}`);
      await ctx.deleteMessage();
      await helpers.safeEdit(ctx, 'Введите маржу в процентах или в сомах:', keyboards.getBackKeyboard());
      ctx.scene.state.waitingForSewingCost = false;
      ctx.scene.state.waitingForMargin = true;
    } catch (e) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, 'Введите корректную сумму (например: 1000)', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForMargin) {
    try {
      let marginInput = ctx.message.text.trim();
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered margin: "${marginInput}"`);
      let marginValue;
      let marginType;
      let isPercentage = marginInput.endsWith('%');

      if (isPercentage) {
        marginValue = helpers.validateInput(ctx, marginInput.slice(0, -1), 'marginPercentage');
        marginType = 'percentage';
        if (marginValue < 0 || marginValue > 1000) {
          await ctx.deleteMessage();
          const newMsg = await helpers.safeEdit(ctx, 'Процент маржи должен быть от 0 до 1000.', keyboards.getBackKeyboard());
          ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
          return;
        }
      } else {
        marginValue = helpers.validateInput(ctx, marginInput, 'marginSom');
        marginType = 'som';
      }
      
      ctx.scene.state.product.marginValue = marginValue;
      ctx.scene.state.product.marginType = marginType;
      await ctx.deleteMessage();

      await helpers.safeEdit(ctx, 'Введите дополнительные расходы в сомах (например, на логистику, упаковку). Введите 0, если их нет.', keyboards.getBackKeyboard());
      ctx.scene.state.waitingForMargin = false;
      ctx.scene.state.waitingForExtraCosts = true;

    } catch (e) {
      if (e.message.includes('validation')) {
         await ctx.deleteMessage();
         const newMsg = await helpers.safeEdit(ctx, 'Введите корректную маржу (например: 10% или 500).', keyboards.getBackKeyboard());
         ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      } else {
        logger.error("Ошибка в блоке waitingForMargin:", e);
        await ctx.reply("Произошла непредвиденная ошибка. Попробуйте еще раз.");
        await ctx.scene.leave();
      }
    }
  }
  else if (ctx.scene.state.waitingForExtraCosts) {
    try {
      const extraCosts = helpers.validateInput(ctx, ctx.message.text, 'extraCosts');
      ctx.scene.state.product.extraCosts = extraCosts;
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered extra costs: ${extraCosts}`);
      await ctx.deleteMessage();

      const productsToGeneratePdf = [];

      for (const fabric of ctx.scene.state.product.selectedFabrics) {
        const productForCalculation = { ...ctx.scene.state.product, fabric: fabric, fabricAmount: fabric.amount };
        
        productsToGeneratePdf.push(productForCalculation);
      }

      const pdfDir = path.join(__dirname, '../../pdfs');
      if (!fs.existsSync(pdfDir)) {
        await fsPromises.mkdir(pdfDir, { recursive: true });
      }
      const combinedPdfFileName = `Расчёты_${ctx.scene.state.product.name.replace(/ /g, '_')}.pdf`;
      const outputPath = path.join(pdfDir, combinedPdfFileName);
      
      logger.info(`Calculator Final Step: User @${ctx.from.username} (${ctx.from.id}) is generating PDF: "${combinedPdfFileName}"`);
      const user = await findUser(ctx.from.id);
      await generatePdf(productsToGeneratePdf, outputPath, ctx.telegram, user);

      await ctx.replyWithDocument({ source: fs.createReadStream(outputPath), filename: combinedPdfFileName });
      
      // Clean up the file after a short delay
      setTimeout(() => {
        try {
          if (fs.existsSync(outputPath)) {
            fs.unlinkSync(outputPath);
          }
        } catch (err) {
          logger.error('Не удалось удалить временный PDF файл:', err);
        }
      }, 30000); // 30 секунд
      
      // Удаляем старое сообщение калькулятора
      if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
        try {
          await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
        } catch(e) {
          logger.warn("Не удалось удалить сообщение калькулятора после расчета:", e.message);
        }
      }

      // Покидаем сцену калькулятора
      await ctx.scene.leave();

      // Отправляем новое, чистое сообщение с главным меню
      const newMainMenu = await ctx.reply('Расчет завершен! Что делаем дальше?', await keyboards.mainMenu(user && user.isAdmin));
      
      // Сохраняем это сообщение как главное для будущих правок
      ctx.session.mainMessage = newMainMenu;

    } catch (e) {
      if (e.message.includes('validation')) {
         await ctx.deleteMessage();
         const newMsg = await helpers.safeEdit(ctx, 'Введите корректную сумму доп. расходов (например: 150).', keyboards.getBackKeyboard());
         ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      } else {
        logger.error("Ошибка в блоке waitingForExtraCosts:", e);
        await ctx.reply("Произошла непредвиденная ошибка. Попробуйте еще раз.");
        await ctx.scene.leave();
      }
    }
  }
});

calculatorScene.action('select_category', async (ctx) => {
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) is selecting a category again.`);
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
  ctx.scene.state.waitingForCategory = true;
});

calculatorScene.action(/^cat_(.+)$/, async (ctx) => {
  const categoryName = ctx.match[1];
  ctx.scene.state.product.category = categoryName;
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected category: "${categoryName}"`);
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName));
  ctx.scene.state.waitingForCategory = false;
  ctx.scene.state.waitingForSubcategory = true;
});

calculatorScene.action('back_to_cat', async (ctx) => {
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) is going back to category selection.`);
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
  ctx.scene.state.waitingForCategory = true;
  ctx.scene.state.waitingForSubcategory = false;
});

calculatorScene.action(/^sub_(.+)$/, async (ctx) => {
  const subcategoryId = ctx.match[1];
  await ctx.answerCbQuery();
  const allCategories = await helpers.loadCategoriesData();
  let subcategoryName;

  for (const category of allCategories) {
    const foundSubcategory = category.subcategories.find(sub => String(sub.id) === subcategoryId);
    if (foundSubcategory) {
      subcategoryName = foundSubcategory.name;
      break;
    }
  }

  if (subcategoryName) {
    ctx.scene.state.product.subcategory = subcategoryName;
    logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected subcategory: "${subcategoryName}"`);
    await helpers.safeEdit(ctx, 'Выберите каталог тканей:', keyboards.getCalculatorCatalogChoiceKeyboard('fabric'));
    ctx.scene.state.waitingForSubcategory = false;
    ctx.scene.state.waitingForFabric = true;
  } else {
    // Handle case where subcategory not found (e.g., log error or send an error message)
    logger.error(`Подкатегория с ID ${subcategoryId} не найдена.`);
    await helpers.safeEdit(ctx, 'Произошла ошибка. Пожалуйста, попробуйте снова.', await keyboards.getBackKeyboard());
  }
});

calculatorScene.action('back_to_subcat', async (ctx) => {
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) is going back to subcategory selection.`);
  await ctx.answerCbQuery();
  const categoryName = ctx.scene.state.product.category;
  await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName));
  ctx.scene.state.waitingForSubcategory = true;
  ctx.scene.state.waitingForFabric = false;
});

calculatorScene.action(/^calc_catalog_(my|global)_fabric$/, async (ctx) => {
  const catalogType = ctx.match[1];
  ctx.scene.state.fabricCatalogType = catalogType;
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected fabric catalog type: "${catalogType}"`);
  const userId = ctx.from.id;

  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(
    ctx.scene.state.product.selectedFabrics.map(f => f.name),
    userId,
    catalogType
  ));
});

calculatorScene.action(/^toggle_fab_(.+)$/, async (ctx) => {
  const fabricName = ctx.match[1];
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.fabricCatalogType || 'all';
  const allFabrics = await helpers.loadFabricsData(userId, catalogType);
  const fabric = allFabrics.find(f => f.name === fabricName);

  if (fabric) {
    const index = ctx.scene.state.product.selectedFabrics.findIndex(f => f.name === fabricName);
    if (index > -1) {
      ctx.scene.state.product.selectedFabrics.splice(index, 1);
      logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) deselected fabric: "${fabricName}"`);
    } else {
      ctx.scene.state.product.selectedFabrics.push(fabric);
      logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected fabric: "${fabricName}"`);
    }
  }

  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(
    ctx.scene.state.product.selectedFabrics.map(f => f.name),
    userId,
    catalogType
  ));
});

calculatorScene.action('select_all_fabrics', async (ctx) => {
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.fabricCatalogType || 'all';
  const allFabrics = await helpers.loadFabricsData(userId, catalogType);
  ctx.scene.state.product.selectedFabrics = allFabrics;
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected all fabrics from "${catalogType}" catalog.`);
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(
    ctx.scene.state.product.selectedFabrics.map(f => f.name),
    userId,
    catalogType
  ));
});

calculatorScene.action('deselect_all_fabrics', async (ctx) => {
  ctx.scene.state.product.selectedFabrics = [];
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) deselected all fabrics.`);
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.fabricCatalogType || 'all';
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(
    ctx.scene.state.product.selectedFabrics.map(f => f.name),
    userId,
    catalogType
  ));
});

calculatorScene.action('done_selecting_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.product.selectedFabrics.length === 0) {
    await ctx.answerCbQuery('Пожалуйста, выберите хотя бы одну ткань.');
    return;
  }
  
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) finished selecting fabrics. Count: ${ctx.scene.state.product.selectedFabrics.length}`);
  ctx.scene.state.currentFabricIndex = 0;
  await helpers.safeEdit(ctx, 'Введите расход ткани (м) для всех выбранных тканей:', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForFabricAmount = true;
});

calculatorScene.action('back_to_fabricAmount', async (ctx) => {
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) is going back to fabric amount entry.`);
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Введите расход ткани (м) для всех выбранных тканей:', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForAccessory = false;
  ctx.scene.state.waitingForFabricAmount = true;
});

calculatorScene.action(/^calc_catalog_(my|global)_accessory$/, async (ctx) => {
  const catalogType = ctx.match[1];
  ctx.scene.state.accessoryCatalogType = catalogType;
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected accessory catalog type: "${catalogType}"`);
  const userId = ctx.from.id;

  await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(
    ctx.scene.state.product.accessories.map(acc => acc.name),
    userId,
    catalogType
  ));
});

calculatorScene.action(/^toggle_acc_(.+)$/, async (ctx) => {
  const accessoryName = ctx.match[1];
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.accessoryCatalogType || 'all';
  const allAccessories = await helpers.loadAccessoriesData(userId, catalogType);
  const accessory = allAccessories.find(a => a.name === accessoryName);

  if (accessory) {
    const index = ctx.scene.state.product.accessories.findIndex(a => a.name === accessoryName);
    if (index > -1) {
      ctx.scene.state.product.accessories.splice(index, 1);
      logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) deselected accessory: "${accessoryName}"`);
    } else {
      ctx.scene.state.product.accessories.push(accessory);
      logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected accessory: "${accessoryName}"`);
    }
  }

  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(
    ctx.scene.state.product.accessories.map(acc => acc.name),
    userId,
    catalogType
  ));
});

calculatorScene.action('done_selecting_accessories', async (ctx) => {
  await ctx.answerCbQuery();
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) finished selecting accessories. Count: ${ctx.scene.state.product.accessories.length}`);
  if (ctx.scene.state.product.accessories.length > 0) {
    ctx.scene.state.currentAccessoryIndex = 0;
    const firstAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
    await helpers.safeEdit(ctx, `Введите количество для "${firstAccessory.name}":`, keyboards.getBackKeyboard());
    ctx.scene.state.waitingForAccessoryQuantities = true;
  } else {
    await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.getBackKeyboard());
    ctx.scene.state.waitingForSewingCost = true;
  }
});

calculatorScene.action('back_action', async (ctx) => {
  await ctx.answerCbQuery();
  let backToState = 'unknown';

  if (ctx.scene.state.waitingForExtraCosts) {
    backToState = 'margin';
    ctx.scene.state.waitingForExtraCosts = false;
    ctx.scene.state.waitingForMargin = true;
    await helpers.safeEdit(ctx, 'Введите маржу в процентах или в сомах:', keyboards.getBackKeyboard());
  } else if (ctx.scene.state.waitingForMargin) {
    backToState = 'sewing cost';
    ctx.scene.state.waitingForMargin = false;
    ctx.scene.state.waitingForSewingCost = true;
    await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.getBackKeyboard());
  } else if (ctx.scene.state.waitingForSewingCost) {
    backToState = 'accessory quantities or selection';
    ctx.scene.state.waitingForSewingCost = false;
    if (ctx.scene.state.product.accessories.length > 0) {
      if (ctx.scene.state.currentAccessoryIndex === undefined || ctx.scene.state.currentAccessoryIndex === ctx.scene.state.product.accessories.length) {
        ctx.scene.state.currentAccessoryIndex = ctx.scene.state.product.accessories.length - 1;
      } else {
        ctx.scene.state.currentAccessoryIndex--;
      }

      if (ctx.scene.state.currentAccessoryIndex >= 0) {
        ctx.scene.state.waitingForAccessoryQuantities = true;
        const prevAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
        await helpers.safeEdit(ctx, `Введите количество для "${prevAccessory.name}":`, keyboards.getBackKeyboard());
      } else {
        ctx.scene.state.waitingForAccessoryQuantities = false;
        ctx.scene.state.waitingForAccessory = true;
        await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name)));
      }
    } else {
      ctx.scene.state.waitingForAccessory = true;
      await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name)));
    }
  } else if (ctx.scene.state.waitingForAccessory) {
    backToState = 'fabric amount';
    ctx.scene.state.waitingForAccessory = false;
    ctx.scene.state.waitingForFabricAmount = true;
    await helpers.safeEdit(ctx, 'Введите расход ткани (м) для всех выбранных тканей:', keyboards.getBackKeyboard());
  } else if (ctx.scene.state.waitingForFabricAmount) {
    backToState = 'fabric selection';
    ctx.scene.state.waitingForFabricAmount = false;
    ctx.scene.state.waitingForFabric = true;
    await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
  } else if (ctx.scene.state.waitingForFabric) {
    backToState = 'subcategory selection';
    ctx.scene.state.waitingForFabric = false;
    ctx.scene.state.waitingForSubcategory = true;
    const categoryName = ctx.scene.state.product.category;
    await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName));
  } else if (ctx.scene.state.waitingForSubcategory) {
    backToState = 'category selection';
    ctx.scene.state.waitingForSubcategory = false;
    ctx.scene.state.waitingForCategory = true;
    await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
  } else if (ctx.scene.state.waitingForCategory) {
    backToState = 'customer name';
    ctx.scene.state.waitingForCategory = false;
    ctx.scene.state.waitingForCustomerName = true;
    await helpers.safeEdit(ctx, 'Введите имя заказчика (например: Иван):', keyboards.getBackKeyboard());
  } else if (ctx.scene.state.waitingForCustomerName) {
    backToState = 'order name';
    ctx.scene.state.waitingForCustomerName = false;
    ctx.scene.state.waitingForName = true;
    await helpers.safeEdit(ctx, 'Введите название заказа (например: Иван худи):', keyboards.getBackKeyboard());
  } else {
    backToState = 'main menu (leaving scene)';
    await ctx.scene.leave();
    const user = await findUser(ctx.from.id);
    await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user.isAdmin));
  }
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) going back to step: ${backToState}`);
});

calculatorScene.action('to_menu', async (ctx) => {
  logger.info(`Клик "В главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из calculatorScene`);
  await ctx.answerCbQuery();
  await ctx.scene.leave();
  const user = await findUser(ctx.from.id);
  await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user.isAdmin));
});

async function getSummaryText(product, fabricOverride = null, fabricAmountOverride = null) {
  const fabric = fabricOverride || product.fabric;
  const fabricAmount = fabricAmountOverride || product.fabricAmount;
  
  const usdToKgsRate = await helpers.getUsdToKgsRate();

  const fabricCost = (fabric && !isNaN(fabric.price) && typeof fabricAmount === 'number') 
    ? Math.round(fabricAmount * fabric.price * usdToKgsRate)
    : 0;

  const accessoryCost = product.accessories.reduce((sum, acc) => sum + (acc.qty * acc.price), 0);
  const sewingCost = product.sewingCost || 0;
  let total = fabricCost + accessoryCost + sewingCost;

  let marginText = '';
  if (product.marginType === 'percentage') {
    total = total * (1 + product.marginValue / 100);
    marginText = `${product.marginValue}%`;
  } else if (product.marginType === 'som') {
    total = total + product.marginValue;
    marginText = `${product.marginValue} сом`;
  }

  return `*Отчет по заказу "${product.name}"*\n\n` +
         `*Категория:* ${product.category}\n` +
         `*Подкатегория:* ${product.subcategory}\n` +
         `*Ткань:* ${fabric.name} (${fabricAmount} м)\n` +
         `  Цена ткани: ${fabric.price} USD/м\n` +
         `  Стоимость ткани: ${fabricCost} сом\n` +
         `*Фурнитура:*\n` +
         (product.accessories.length > 0 ? 
            product.accessories.map(acc => `  - ${acc.name} (${acc.qty} шт) - ${acc.qty * acc.price} сом`).join('\n') : 
            '  Нет данных') + '\n' +
         `*Стоимость пошива:* ${sewingCost} сом\n` +
         `*Маржа:* ${marginText}\n` +
         `\n*ИТОГО: ${Math.round(total)} сом*`;
}

module.exports = { calculatorScene };