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

const scene = new Scenes.BaseScene('calculator');

scene.enter(async (ctx) => {
  ctx.session.calc = { _userId: ctx.from.id };
  ctx.scene.state.product = { accessories: [], selectedFabrics: [] };
  
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;

  const msg = await ctx.reply(
    'Введите название заказа (например: Иван худи):',
    keyboards.backAndMainMenuKeyboard()
  );
  ctx.scene.state.mainMessage = msg;

  ctx.scene.state.waitingForName = true;
});

scene.on('text', async (ctx) => {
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
    await ctx.deleteMessage();
    await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
    ctx.scene.state.waitingForName = false;
    ctx.scene.state.waitingForCategory = true;
  }
  else if (ctx.scene.state.waitingForFabricAmount) {
    try {
      const amount = helpers.validateInput(ctx, ctx.message.text, 'fabricAmount');
      ctx.scene.state.product.commonFabricAmount = amount;
      logger.event(ctx.from.id, 'COMMON_FABRIC_AMOUNT_ENTERED', { amount: amount });
      await ctx.deleteMessage();

      ctx.scene.state.product.selectedFabrics.forEach(f => {
        f.amount = amount;
      });

      await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name)));
      ctx.scene.state.waitingForFabricAmount = false;
      ctx.scene.state.waitingForAccessory = true;
      ctx.scene.state.currentFabricIndex = undefined;
    } catch (e) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('Введите корректное число (например: 2.5)', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForAccessoryQuantities) {
    try {
      const qty = helpers.validateInput(ctx, ctx.message.text, 'accessoryQty');
      const currentAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
      currentAccessory.qty = qty;
      logger.event(ctx.from.id, 'ACCESSORY_QTY_ENTERED', { accessory: currentAccessory.name, qty: qty });
      await ctx.deleteMessage();

      ctx.scene.state.currentAccessoryIndex++;

      if (ctx.scene.state.currentAccessoryIndex < ctx.scene.state.product.accessories.length) {
        const nextAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
        await helpers.safeEdit(ctx, `Введите количество для \"${nextAccessory.name}\":`, keyboards.backAndMainMenuKeyboard());
      } else {
        await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.backAndMainMenuKeyboard());
        ctx.scene.state.waitingForAccessoryQuantities = false;
        ctx.scene.state.waitingForSewingCost = true;
        ctx.scene.state.currentAccessoryIndex = undefined;
      }
    } catch (e) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('Введите корректное число (например: 3)', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForSewingCost) {
    try {
      const cost = helpers.validateInput(ctx, ctx.message.text, 'sewingCost');
      ctx.scene.state.product.sewingCost = cost;
      await ctx.deleteMessage();
      await helpers.safeEdit(ctx, 'Введите маржу в процентах или в сомах:', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.waitingForSewingCost = false;
      ctx.scene.state.waitingForMargin = true;
    } catch (e) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('Введите корректную сумму (например: 1000)', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
  }
  else if (ctx.scene.state.waitingForMargin) {
    try {
      let marginInput = ctx.message.text.trim();
      let marginValue;
      let marginType;
      let isPercentage = marginInput.endsWith('%');

      if (isPercentage) {
        marginValue = helpers.validateInput(ctx, marginInput.slice(0, -1), 'marginPercentage');
        marginType = 'percentage';
        if (marginValue < 0 || marginValue > 1000) {
          await ctx.deleteMessage();
          const errorMsg = await ctx.reply('Процент маржи должен быть от 0 до 1000.', keyboards.backAndMainMenuKeyboard());
          ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
          return;
        }
      } else {
        marginValue = helpers.validateInput(ctx, marginInput, 'marginSom');
        marginType = 'som';
      }
      
      ctx.scene.state.product.marginValue = marginValue;
      ctx.scene.state.product.marginType = marginType;
      await ctx.deleteMessage();

      if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
        await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
        ctx.scene.state.mainMessage = undefined;
      }

      const productsToGeneratePdf = [];

      for (const fabric of ctx.scene.state.product.selectedFabrics) {
        const productForCalculation = { ...ctx.scene.state.product, fabric: fabric, fabricAmount: fabric.amount };
        
        await ctx.reply(await getSummaryText(productForCalculation, fabric, fabric.amount), { parse_mode: 'Markdown' });

        productsToGeneratePdf.push(productForCalculation);
      }

      const pdfDir = path.join(__dirname, '../../pdfs');
      if (!fs.existsSync(pdfDir)) {
        await fsPromises.mkdir(pdfDir, { recursive: true });
      }
      const combinedPdfFileName = `Расчёты ${ctx.scene.state.product.name}.pdf`;
      const outputPath = path.join(pdfDir, combinedPdfFileName);
      
      await generatePdf(productsToGeneratePdf, outputPath);
      await ctx.replyWithDocument({ source: fs.createReadStream(outputPath), filename: combinedPdfFileName });
      setTimeout(() => fs.unlinkSync(outputPath), 10000);

      const userId = ctx.from.id;
      const user = await findUser(userId);
      const isAdmin = user && user.isAdmin;
      const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
      ctx.session.mainMessage = msg;
      ctx.scene.leave();
    } catch (e) {
      await ctx.deleteMessage();
      const errorMsg = await ctx.reply('Введите корректную маржу (например: 10% или 500).', keyboards.backAndMainMenuKeyboard());
      ctx.scene.state.lastValidationErrorMessageId = errorMsg.message_id;
    }
  }
});

scene.action('select_category', async (ctx) => {
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
  ctx.scene.state.waitingForCategory = true;
});

scene.action(/^cat_(.+)$/, async (ctx) => {
  const categoryName = ctx.match[1];
  ctx.scene.state.product.category = categoryName;
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName));
  ctx.scene.state.waitingForCategory = false;
  ctx.scene.state.waitingForSubcategory = true;
});

scene.action('back_to_cat', async (ctx) => {
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
  ctx.scene.state.waitingForCategory = true;
  ctx.scene.state.waitingForSubcategory = false;
});

scene.action(/^sub_(.+)$/, async (ctx) => {
  const subcategoryName = ctx.match[1];
  ctx.scene.state.product.subcategory = subcategoryName;
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
  ctx.scene.state.waitingForSubcategory = false;
  ctx.scene.state.waitingForFabric = true;
});

scene.action('back_to_subcat', async (ctx) => {
  await ctx.answerCbQuery();
  const categoryName = ctx.scene.state.product.category;
  await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName));
  ctx.scene.state.waitingForSubcategory = true;
  ctx.scene.state.waitingForFabric = false;
});

scene.action(/^toggle_fab_(.+)$/, async (ctx) => {
  const fabricName = ctx.match[1];
  const userId = ctx.from.id;
  const allFabrics = await helpers.loadFabricsData(userId);
  const fabric = allFabrics.find(f => f.name === fabricName);

  if (fabric) {
    const index = ctx.scene.state.product.selectedFabrics.findIndex(f => f.name === fabricName);
    if (index > -1) {
      ctx.scene.state.product.selectedFabrics.splice(index, 1);
    } else {
      ctx.scene.state.product.selectedFabrics.push(fabric);
    }
  }

  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
});

scene.action('select_all_fabrics', async (ctx) => {
  const userId = ctx.from.id;
  const allFabrics = await helpers.loadFabricsData(userId);
  ctx.scene.state.product.selectedFabrics = allFabrics;
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
});

scene.action('deselect_all_fabrics', async (ctx) => {
  ctx.scene.state.product.selectedFabrics = [];
  await ctx.answerCbQuery();
  const userId = ctx.from.id;
  await helpers.safeEdit(ctx, 'Выберите ткань:', await keyboards.fabrics(ctx.scene.state.product.selectedFabrics.map(f => f.name)));
});

scene.action('done_selecting_fabrics', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.product.selectedFabrics.length === 0) {
    await ctx.answerCbQuery('Пожалуйста, выберите хотя бы одну ткань.');
    return;
  }
  
  ctx.scene.state.currentFabricIndex = 0;
  await helpers.safeEdit(ctx, 'Введите расход ткани (м) для всех выбранных тканей:', keyboards.backAndMainMenuKeyboard());
  ctx.scene.state.waitingForFabricAmount = true;
});

scene.action('back_to_fabricAmount', async (ctx) => {
  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Введите расход ткани (м) для всех выбранных тканей:', keyboards.backAndMainMenuKeyboard());
  ctx.scene.state.waitingForAccessory = false;
  ctx.scene.state.waitingForFabricAmount = true;
});

scene.action(/^toggle_acc_(.+)$/, async (ctx) => {
  const accessoryName = ctx.match[1];
  const userId = ctx.from.id;
  const allAccessories = await helpers.loadAccessoriesData(userId);
  const accessory = allAccessories.find(a => a.name === accessoryName);

  if (accessory) {
    const index = ctx.scene.state.product.accessories.findIndex(a => a.name === accessoryName);
    if (index > -1) {
      ctx.scene.state.product.accessories.splice(index, 1);
    } else {
      ctx.scene.state.product.accessories.push(accessory);
    }
  }

  await ctx.answerCbQuery();
  await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name)));
});

scene.action('done_selecting_accessories', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.product.accessories.length > 0) {
    ctx.scene.state.currentAccessoryIndex = 0;
    const firstAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
    await helpers.safeEdit(ctx, `Введите количество для \"${firstAccessory.name}\":`, keyboards.backAndMainMenuKeyboard());
    ctx.scene.state.waitingForAccessoryQuantities = true;
  } else {
    await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.backAndMainMenuKeyboard());
    ctx.scene.state.waitingForSewingCost = true;
  }
});

scene.action('back_action', async (ctx) => {
  await ctx.answerCbQuery();

  if (ctx.scene.state.waitingForMargin) {
    // Go back to waitingForSewingCost
    ctx.scene.state.waitingForMargin = false;
    ctx.scene.state.waitingForSewingCost = true;
    await helpers.safeEdit(ctx, 'Введите стоимость пошива (сом):', keyboards.backAndMainMenuKeyboard());
  } else if (ctx.scene.state.waitingForSewingCost) {
    // Go back to waitingForAccessoryQuantities or waitingForAccessory
    ctx.scene.state.waitingForSewingCost = false;
    if (ctx.scene.state.product.accessories.length > 0) {
      ctx.scene.state.waitingForAccessoryQuantities = true;
      // Reset accessory index to the last one if it was finished, or to the current one if not
      ctx.scene.state.currentAccessoryIndex = ctx.scene.state.product.accessories.length - 1; // Go back to the last accessory for input
      const prevAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
      await helpers.safeEdit(ctx, `Введите количество для "${prevAccessory.name}":`, keyboards.backAndMainMenuKeyboard());
    } else {
      ctx.scene.state.waitingForAccessory = true; // Go back to accessory selection
      await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name)));
    }
  } else if (ctx.scene.state.waitingForAccessoryQuantities) {
    // Go back to previous accessory quantity or accessory selection
    ctx.scene.state.currentAccessoryIndex--;
    if (ctx.scene.state.currentAccessoryIndex >= 0) {
      const prevAccessory = ctx.scene.state.product.accessories[ctx.scene.state.currentAccessoryIndex];
      await helpers.safeEdit(ctx, `Введите количество для "${prevAccessory.name}":`, keyboards.backAndMainMenuKeyboard());
    } else {
      ctx.scene.state.waitingForAccessoryQuantities = false;
      ctx.scene.state.waitingForAccessory = true;
      await helpers.safeEdit(ctx, 'Выберите фурнитуру:', await keyboards.accessories(ctx.scene.state.product.accessories.map(acc => acc.name)));
    }
  } else if (ctx.scene.state.waitingForAccessory) {
    // Go back to waitingForFabricAmount
    ctx.scene.state.waitingForAccessory = false;
    ctx.scene.state.waitingForFabricAmount = true;
    await helpers.safeEdit(ctx, 'Введите количество ткани:', keyboards.backAndMainMenuKeyboard());
  } else if (ctx.scene.state.waitingForFabricAmount) {
    // Go back to subcategory selection
    ctx.scene.state.waitingForFabricAmount = false;
    ctx.scene.state.waitingForSubcategory = true;
    const categoryName = ctx.scene.state.product.category;
    await helpers.safeEdit(ctx, 'Выберите подкатегорию:', await keyboards.subcategories(categoryName));
  } else if (ctx.scene.state.waitingForSubcategory) {
    // Go back to category selection
    ctx.scene.state.waitingForSubcategory = false;
    ctx.scene.state.waitingForCategory = true;
    await helpers.safeEdit(ctx, 'Выберите категорию:', await keyboards.categories());
  } else if (ctx.scene.state.waitingForName) {
    // If at the very beginning (waiting for name), "Back" means go to main menu
    const userId = ctx.from.id;
    const user = await findUser(userId);
    const isAdmin = user && user.isAdmin;
    const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
    ctx.session.mainMessage = msg;
    ctx.scene.leave();
  }
});

scene.action('to_menu', async (ctx) => {
  await ctx.answerCbQuery();
  if (ctx.scene.state.mainMessage && ctx.scene.state.mainMessage.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat.id, ctx.scene.state.mainMessage.message_id);
      ctx.session.mainMessage = undefined;
    } catch (e) {
      logger.warn('Не удалось удалить сообщение сцены calculatorScene при выходе в меню:', e);
    }
  }
  ctx.scene.leave();
  const userId = ctx.from.id;
  const user = await findUser(userId);
  const isAdmin = user && user.isAdmin;
  const msg = await ctx.reply('Добро пожаловать!', await keyboards.mainMenu(isAdmin));
  ctx.session.mainMessage = msg;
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

module.exports = scene;