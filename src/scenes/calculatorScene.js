const { Scenes, Markup } = require('telegraf');
const { generatePdf, generateCommercialOfferPdf } = require('../pdfGenerator');
const path = require('path');
const fs = require('fs');
const fsPromises = require('fs').promises;
const { findUser } = require('../utils/userManagement');
const logger = require('../utils/logger');
const helpers = require('../utils/helpers');
const keyboards = require('../keyboards/keyboards');

const calculatorScene = new Scenes.BaseScene('calculatorScene');

calculatorScene.enter(async (ctx) => {
  logger.info(`Scene Enter: User @${ctx.from.username} (${ctx.from.id}) entered calculatorScene`);
  ctx.scene.state.product = { accessories: [], selectedFabrics: [] };
  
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
    const name = ctx.message.text.trim();
    if (!name) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Название заказа не может быть пустым. Пожалуйста, введите, например: Иван худи', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      return;
    }
    ctx.scene.state.product.name = name;
    logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered order name: "${name}"`);
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Введите имя заказчика (например: Иван):', keyboards.getBackKeyboard());
    ctx.scene.state.waitingForName = false;
    ctx.scene.state.waitingForCustomerName = true;
  }
  else if (ctx.scene.state.waitingForCustomerName) {
    const customerName = ctx.message.text.trim();
    if (!customerName) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Имя заказчика не может быть пустым. Пожалуйста, введите, например: Иван', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      return;
    }
    ctx.scene.state.product.customerName = customerName;
    logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered customer name: "${customerName}"`);
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Отправьте пожалуйста фотографии образца (до 2 фото).', keyboards.getPhotosKeyboard());
    ctx.scene.state.waitingForCustomerName = false;
    ctx.scene.state.waitingForPhotos = true;
    ctx.scene.state.product.photos = [];
  }
  else if (ctx.scene.state.waitingForMinOrderQuantity) {
    try {
      const minQuantity = helpers.validateInput(ctx, ctx.message.text, 'minOrderQuantity');
      ctx.scene.state.product.minOrderQuantity = minQuantity;
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered min order quantity: ${minQuantity}`);
      await ctx.deleteMessage();
      await helpers.safeEdit(ctx, 'Введите описание и характеристики:', keyboards.getBackKeyboard());
      ctx.scene.state.waitingForMinOrderQuantity = false;
      ctx.scene.state.waitingForDescriptionAndCharacteristics = true;
    } catch (e) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Введите корректное число для минимального заказа, например: 10', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForDescriptionAndCharacteristics) {
    const desc = ctx.message.text.trim();
    if (!desc) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Описание не может быть пустым. Пожалуйста, введите, например: "Толстовка из футера, утеплённая, с капюшоном"', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      return;
    }
    ctx.scene.state.product.descriptionAndCharacteristics = desc;
    logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered description and characteristics: "${desc}"`);
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Выберите категорию:', keyboards.getCalculatorCategoryCatalogChoiceKeyboard());
    ctx.scene.state.waitingForDescriptionAndCharacteristics = false;
    ctx.scene.state.waitingForCategoryCatalogChoice = true;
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
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Введите корректное число расхода ткани, например: 2.5', keyboards.getBackKeyboard());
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
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Введите корректное число для количества, например: 3', keyboards.getBackKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForSewingCost) {
    try {
      const cost = helpers.validateInput(ctx, ctx.message.text, 'sewingCost');
      ctx.scene.state.product.sewingCost = cost;
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) entered sewing cost: ${cost}`);
      await ctx.deleteMessage();
      await helpers.safeEdit(ctx, 'Введите маржу в процентах или в сомах(например: 20% или 120):', keyboards.getBackKeyboard());
      ctx.scene.state.waitingForSewingCost = false;
      ctx.scene.state.waitingForMargin = true;
    } catch (e) {
      await ctx.deleteMessage();
      const newMsg = await helpers.safeEdit(ctx, '⚠️ Введите корректную сумму пошива, например: 1000', keyboards.getBackKeyboard());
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
          const newMsg = await helpers.safeEdit(ctx, '⚠️ Процент маржи должен быть от 0 до 1000. Например: 20%', keyboards.getBackKeyboard());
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
        const newMsg = await helpers.safeEdit(ctx, '⚠️ Введите корректную маржу, например: 10% или 500', keyboards.getBackKeyboard());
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

      // Расчет себестоимости и финальной суммы для каждого продукта перед генерацией PDF
      for (const fabric of ctx.scene.state.product.selectedFabrics) {
        const productForCalculation = { ...ctx.scene.state.product, fabric: fabric, fabricAmount: fabric.amount };

        // Получаем курс один раз для всех расчетов
        const usdToKgsRate = await helpers.getUsdToKgsRate();
        
        // Расчет стоимости для текущего продукта
        const fabricCost = Math.round(productForCalculation.fabricAmount * productForCalculation.fabric.price * usdToKgsRate);
        const accessoryCost = productForCalculation.accessories.reduce((sum, acc) => sum + (acc.qty * acc.price), 0);
        const sewingCost = productForCalculation.sewingCost || 0;
        const extraCosts = productForCalculation.extraCosts || 0;
        
        const costOfGoodsAndLabor = fabricCost + accessoryCost + sewingCost;

        let productionCostsAmount = 0;

        if (productForCalculation.marginType === 'percentage') {
          productionCostsAmount = costOfGoodsAndLabor * (productForCalculation.marginValue / 100); 
        } else if (productForCalculation.marginType === 'som') {
          productionCostsAmount = productForCalculation.marginValue; 
        }

        const subtotalAfterProductionCosts = costOfGoodsAndLabor + productionCostsAmount;
        const finalTotal = subtotalAfterProductionCosts + extraCosts; 

        productForCalculation.finalTotal = finalTotal; // Сохраняем finalTotal в объект продукта
        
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

      // Генерируем и отправляем вторую PDF (коммерческое предложение)
      const commercialOfferFileName = `Коммерческое_предложение_${ctx.scene.state.product.name.replace(/ /g, '_')}.pdf`;
      const commercialOfferOutputPath = path.join(pdfDir, commercialOfferFileName);
      logger.info(`Calculator Final Step: User @${ctx.from.username} (${ctx.from.id}) is generating Commercial Offer PDF: "${commercialOfferFileName}"`);
      await generateCommercialOfferPdf(productsToGeneratePdf, commercialOfferOutputPath, ctx.telegram, user);
      await ctx.replyWithDocument({ source: fs.createReadStream(commercialOfferOutputPath), filename: commercialOfferFileName });
      
      // Clean up the files after a short delay
      setTimeout(() => {
        try {
          if (fs.existsSync(outputPath)) {
            fs.unlinkSync(outputPath);
          }
          if (fs.existsSync(commercialOfferOutputPath)) {
            fs.unlinkSync(commercialOfferOutputPath);
          }
        } catch (err) {
          logger.error('Не удалось удалить временные PDF файлы:', err);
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
      await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user.isAdmin));

    } catch (e) {
      if (e.message.includes('validation')) {
        await ctx.deleteMessage();
        const newMsg = await helpers.safeEdit(ctx, '⚠️ Введите корректную сумму доп. расходов, например: 150', keyboards.getBackKeyboard());
        ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
      } else {
        logger.error("Ошибка в блоке waitingForExtraCosts:", e);
        await ctx.reply("Произошла непредвиденная ошибка. Попробуйте еще раз.");
        await ctx.scene.leave();
      }
    }
  }
});

calculatorScene.on('photo', async (ctx) => {
  if (ctx.scene.state.waitingForPhotos) {
    const photoId = ctx.message.photo[ctx.message.photo.length - 1].file_id;
    if (!ctx.scene.state.product.photos) {
      ctx.scene.state.product.photos = [];
    }
    if (ctx.scene.state.product.photos.length < 2) {
      ctx.scene.state.product.photos.push(photoId);
      logger.info(`Calculator Input: User @${ctx.from.username} (${ctx.from.id}) added photo: ${photoId}`);
      const newMsg = await helpers.safeEdit(ctx, `Фотография добавлена. Всего ${ctx.scene.state.product.photos.length} из 2.`, keyboards.getPhotosKeyboard());
      ctx.scene.state.mainMessage = newMsg; // Обновляем ссылку на главное сообщение
    } else {
      const newMsg = await helpers.safeEdit(ctx, 'Вы достигли лимита в 2 фотографий.', keyboards.getPhotosKeyboard());
      ctx.scene.state.mainMessage = newMsg; // Обновляем ссылку на главное сообщение
    }
    await ctx.deleteMessage();
  }
});

calculatorScene.action('done_adding_photos', async (ctx) => {
  await ctx.answerCbQuery();
  if (!ctx.scene.state.product.photos || ctx.scene.state.product.photos.length === 0) {
    const newMsg = await helpers.safeEdit(ctx, '⚠️ Пожалуйста, добавьте хотя бы одну фотографию образца. Например, отправьте фото изделия.', keyboards.getPhotosKeyboard());
    ctx.scene.state.lastValidationErrorMessageId = newMsg.message_id;
    return;
  }
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) done adding photos.`);
  await helpers.safeEdit(ctx, 'Введите минимальное количество заказа:', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForPhotos = false;
  ctx.scene.state.waitingForMinOrderQuantity = true;
});

calculatorScene.action('skip_adding_photos', async (ctx) => {
  await ctx.answerCbQuery();
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) skipped adding photos.`);
  await helpers.safeEdit(ctx, 'Введите минимальное количество заказа:', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForPhotos = false;
  ctx.scene.state.waitingForMinOrderQuantity = true;
});

calculatorScene.action('select_category', async (ctx) => {
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) is selecting a category again.`);
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите категорию:', keyboards.getCalculatorCategoryCatalogChoiceKeyboard());
  ctx.scene.state.waitingForCategoryCatalogChoice = true;
  ctx.scene.state.waitingForCategory = false;
});

calculatorScene.action(/^calc_catalog_(my|global)_category$/, async (ctx) => {
  const catalogType = ctx.match[1];
  ctx.scene.state.categoryCatalogType = catalogType;
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected category catalog type: "${catalogType}"`);
  const userId = ctx.from.id;

  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories(userId, catalogType));
  ctx.scene.state.waitingForCategoryCatalogChoice = false;
  ctx.scene.state.waitingForCategory = true;
});

calculatorScene.action(/^cat_(.+)$/, async (ctx) => {
  const categoryName = ctx.match[1];
  ctx.scene.state.product.category = categoryName;
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected category: "${categoryName}"`);
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.categoryCatalogType;
  const allCategories = await helpers.loadCategoriesData(userId, catalogType);
  const selectedCategory = allCategories.find(c => c.name === categoryName);

  if (selectedCategory && selectedCategory.subcategories && selectedCategory.subcategories.length > 0) {
    await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName, userId, catalogType));
    ctx.scene.state.waitingForCategory = false;
    ctx.scene.state.waitingForSubcategory = true;
  } else {
    await helpers.safeEdit(ctx, 'У этой категории нет подкатегорий. Переходите к выбору тканей:', keyboards.getCalculatorCatalogChoiceKeyboard('fabric'));
    ctx.scene.state.waitingForCategory = false;
    ctx.scene.state.waitingForFabric = true;
  }
});

calculatorScene.action('back_to_cat', async (ctx) => {
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) is going back to category selection.`);
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.categoryCatalogType;
  await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories(userId, catalogType));
  ctx.scene.state.waitingForCategory = true;
  ctx.scene.state.waitingForSubcategory = false;
});

calculatorScene.action(/^sub_(.+)$/, async (ctx) => {
  const subcategoryId = ctx.match[1];
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.categoryCatalogType;
  const allCategories = await helpers.loadCategoriesData(userId, catalogType);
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
    logger.error(`Подкатегория с ID ${subcategoryId} не найдена.`);
    await helpers.safeEdit(ctx, 'Произошла ошибка. Пожалуйста, попробуйте снова.', await keyboards.getBackKeyboard());
  }
});

calculatorScene.action('back_to_subcat', async (ctx) => {
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) is going back to subcategory selection.`);
  await ctx.answerCbQuery();
  const categoryName = ctx.scene.state.product.category;
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.categoryCatalogType;
  await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName, userId, catalogType));
  ctx.scene.state.waitingForSubcategory = true;
  ctx.scene.state.waitingForFabric = false;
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
        const userId = ctx.from.id;
        const catalogType = ctx.scene.state.accessoryCatalogType;
        await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name), userId, catalogType));
      }
    } else {
      ctx.scene.state.waitingForAccessory = true;
      const userId = ctx.from.id;
      const catalogType = ctx.scene.state.accessoryCatalogType;
      await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name), userId, catalogType));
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
    const userId = ctx.from.id;
    const catalogType = ctx.scene.state.fabricCatalogType;
    await helpers.safeEdit(ctx, 'Выберите ткань (максимум 3 вида):', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name), userId, catalogType));
  } else if (ctx.scene.state.waitingForFabric) {
    backToState = 'subcategory selection';
    ctx.scene.state.waitingForFabric = false;
    ctx.scene.state.waitingForSubcategory = true;
    const categoryName = ctx.scene.state.product.category;
    const userId = ctx.from.id;
    const catalogType = ctx.scene.state.categoryCatalogType;
    await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName, userId, catalogType));
  } else if (ctx.scene.state.waitingForSubcategory) {
    backToState = 'category selection';
    ctx.scene.state.waitingForSubcategory = false;
    ctx.scene.state.waitingForCategory = true;
    const userId = ctx.from.id;
    await helpers.safeEdit(ctx, 'Выберите категорию:', keyboards.getCalculatorCategoryCatalogChoiceKeyboard());
  } else if (ctx.scene.state.waitingForCategory) {
    backToState = 'category catalog choice';
    ctx.scene.state.waitingForCategory = false;
    ctx.scene.state.waitingForCategoryCatalogChoice = true;
    await helpers.safeEdit(ctx, 'Выберите тип каталога категорий:', keyboards.getCalculatorCategoryCatalogChoiceKeyboard());
  } else if (ctx.scene.state.waitingForCategoryCatalogChoice) {
    backToState = 'description and characteristics';
    ctx.scene.state.waitingForCategoryCatalogChoice = false;
    ctx.scene.state.waitingForDescriptionAndCharacteristics = true;
    await helpers.safeEdit(ctx, 'Введите описание и характеристики:', keyboards.getBackKeyboard());
  } else if (ctx.scene.state.waitingForMinOrderQuantity) {
    backToState = 'photos';
    ctx.scene.state.waitingForMinOrderQuantity = false;
    ctx.scene.state.waitingForPhotos = true;
    await helpers.safeEdit(ctx, 'Отправьте пожалуйста фотографии образца (до 2 фото).', keyboards.getPhotosKeyboard());
  } else if (ctx.scene.state.waitingForDescriptionAndCharacteristics) {
    backToState = 'min order quantity';
    ctx.scene.state.waitingForDescriptionAndCharacteristics = false;
    ctx.scene.state.waitingForMinOrderQuantity = true;
    await helpers.safeEdit(ctx, 'Введите минимальное количество заказа:', keyboards.getBackKeyboard());
  } else if (ctx.scene.state.waitingForPhotos) {
    backToState = 'customer name';
    ctx.scene.state.waitingForPhotos = false;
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

calculatorScene.action('back_to_category_catalog_choice', async (ctx) => {
  logger.info(`Calculator Back: User @${ctx.from.username} (${ctx.from.id}) is going back to category catalog choice.`);
  await ctx.answerCbQuery();
  ctx.scene.state.waitingForCategory = false;
  ctx.scene.state.waitingForCategoryCatalogChoice = true;
  await helpers.safeEdit(ctx, 'Выберите тип каталога категорий:', keyboards.getCalculatorCategoryCatalogChoiceKeyboard());
});

calculatorScene.action('to_menu', async (ctx) => {
  logger.info(`Клик "В главное меню": Пользователь @${ctx.from.username} (${ctx.from.id}) из calculatorScene`);
  await ctx.answerCbQuery();
  await ctx.scene.leave();
  const user = await findUser(ctx.from.id);
  await helpers.safeEdit(ctx, 'Добро пожаловать!', await keyboards.mainMenu(user.isAdmin));
});

calculatorScene.action('back_to_fabricAmount', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.scene.state.waitingForAccessory = true;
  ctx.scene.state.waitingForFabricAmount = false;
  ctx.scene.state.currentAccessoryIndex = undefined;
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.fabricCatalogType;
  await helpers.safeEdit(ctx, 'Выберите ткань (максимум 3 вида):', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name), userId, catalogType));
});

calculatorScene.action(/^toggle_fab_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const fabricName = ctx.match[1];
  const userId = ctx.from.id;
  const catalogType = ctx.scene.state.fabricCatalogType; // Assuming fabricCatalogType is stored here

  const allFabrics = await helpers.loadFabricsData(userId, catalogType);
  const fabric = allFabrics.find(f => f.name === fabricName);

  if (fabric) {
    const selectedFabricIndex = ctx.scene.state.product.selectedFabrics.findIndex(f => f.name === fabric.name);

    if (selectedFabricIndex > -1) {
      // Ткань уже выбрана, удаляем ее
      ctx.scene.state.product.selectedFabrics.splice(selectedFabricIndex, 1);
      logger.info(`Calculator Action: User @${ctx.from.username} (${userId}) deselected fabric: ${fabricName}`);
    } else {
      // Ткань не выбрана, добавляем ее, если выбрано менее 3-х
      if (ctx.scene.state.product.selectedFabrics.length < 3) {
        ctx.scene.state.product.selectedFabrics.push({ ...fabric, amount: 0 }); // Добавляем с количеством по умолчанию 0
        logger.info(`Calculator Action: User @${ctx.from.username} (${userId}) selected fabric: ${fabricName}`);
      } else {
        await ctx.answerCbQuery('Вы можете выбрать максимум 3 ткани для одного расчёта.', true);
        logger.warn(`Calculator Action: User @${ctx.from.username} (${userId}) tried to select more than 3 fabrics.`);
      }
    }
    // Обновляем клавиатуру, чтобы отразить новый выбор
    const currentSelectedFabricNames = ctx.scene.state.product.selectedFabrics.map(f => f.name);
    await helpers.safeEdit(ctx, ctx.callbackQuery.message.text, await keyboards.fabrics(currentSelectedFabricNames, userId, catalogType));
  } else {
    logger.warn(`Fabric "${fabricName}" not found for toggling.`);
  }
});

calculatorScene.action('done_selecting_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) finished selecting fabrics. Count: ${ctx.scene.state.product.selectedFabrics.length}`);

  if (ctx.scene.state.product.selectedFabrics.length === 0) {
    await helpers.safeEdit(ctx, '⚠️ Пожалуйста, выберите хотя бы одну ткань.', await keyboards.fabrics(
      ctx.scene.state.product.selectedFabrics.map(f => f.name),
      ctx.from.id,
      ctx.scene.state.fabricCatalogType
    ));
    return;
  }

  await helpers.safeEdit(ctx, 'Введите расход ткани (м) для всех выбранных тканей:', keyboards.getBackKeyboard());
  ctx.scene.state.waitingForFabric = false;
  ctx.scene.state.waitingForFabricAmount = true;
});

calculatorScene.action(/^calc_catalog_(my|global)_fabric$/, async (ctx) => {
  const catalogType = ctx.match[1];
  ctx.scene.state.fabricCatalogType = catalogType; // Сохраняем тип каталога тканей
  logger.info(`Calculator Action: User @${ctx.from.username} (${ctx.from.id}) selected fabric catalog type: "${catalogType}"`);
  const userId = ctx.from.id;

  await ctx.answerCbQuery();

  const allFabrics = await helpers.loadFabricsData(userId, catalogType);
  const currentSelectedFabricNames = ctx.scene.state.product.selectedFabrics.map(f => f.name);

  let messageText = 'Выберите ткань (максимум 3 вида):';
  let replyKeyboard = await keyboards.fabrics(currentSelectedFabricNames, userId, catalogType);

  if (allFabrics.length === 0) {
    messageText = `В каталоге "${catalogType === 'my' ? 'Мои' : 'Общие'}" нет доступных тканей. Вы можете добавить их в разделе "Мои каталоги".`;
    replyKeyboard = Markup.inlineKeyboard([
      [Markup.button.callback('⬅️ Назад к подкатегориям', 'back_to_subcat')]
    ]); // Only show back button if no fabrics
  }

  await helpers.safeEdit(ctx, messageText, replyKeyboard);
  ctx.scene.state.waitingForFabric = true;
});

module.exports = { calculatorScene };