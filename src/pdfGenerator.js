const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const helpers = require('./utils/helpers'); // Подключаем хелперы для курса

const creamyBg = '#FDF5E6';
const darkText = '#2C3E50';
const lightText = '#7F8C8D';
const accentColor = '#2980B9';
const redColor = '#E74C3C';

// Асинхронная функция для получения изображения по URL
async function getImage(url) {
  try {
    const response = await axios.get(url, { responseType: 'arraybuffer' });
    return response.data;
  } catch (error) {
    console.error('Ошибка при загрузке изображения:', error);
    return null;
  }
}

const drawSection = (doc, title, content) => {
  doc.font('DejaVuSans-Bold').fontSize(14).fillColor(darkText).text(title);
  doc.lineCap('round').moveTo(50, doc.y).lineTo(550, doc.y).stroke(accentColor).moveDown(0.5);
  doc.font('DejaVuSans').fontSize(12).fillColor(darkText);
  content();
  doc.moveDown();
};

// Асинхронная функция для генерации PDF
async function generatePdf(products, outputPath, telegram, user) {
  const doc = new PDFDocument({ margin: 50, size: 'A4' });
  const stream = fs.createWriteStream(outputPath);
  doc.pipe(stream);

  // --- Шрифты и цвета ---
  doc.registerFont('DejaVuSans', path.join(__dirname, '../fonts/djsans/DejaVuSans.ttf'));
  doc.registerFont('DejaVuSans-Bold', path.join(__dirname, '../fonts/djsans/DejaVuSans-Bold.ttf'));

  // --- Фон ---
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(creamyBg);
  doc.fillColor(darkText);

  // --- Логотип (фото пользователя) ---
  let logoImage = null;
  if (user && user.photo_file_id && telegram) {
    try {
      const file = await telegram.getFile(user.photo_file_id);
      const url = `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`;
      logoImage = await getImage(url);
    } catch (error) {
      console.error('Не удалось загрузить фото профиля для PDF:', error);
    }
  }

  // --- Шапка ---
  const pageCenterX = doc.page.width / 2;
  let topY = 40;

  if (logoImage) {
    // Размещаем логотип по центру
    const logoSize = 80; // Размер логотипа (ширина и высота)
    const logoX = pageCenterX - (logoSize / 2);
    const logoY = topY;

    doc.save(); // Сохраняем текущее состояние документа
    // doc.circle(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2).clip(); // Обрезаем по кругу
    doc.image(logoImage, logoX, logoY, { width: logoSize, height: logoSize, fit: [logoSize, logoSize] });
    doc.restore(); // Восстанавливаем состояние документа, чтобы дальнейшие элементы не были обрезаны
    
    topY += logoSize + 20; // Увеличиваем отступ после логотипа
  }

  
  doc.font('DejaVuSans-Bold').fontSize(20).text('Расчет стоимости изделия', 50, topY);
  topY += 30;
  
  // Используем имя заказчика, если оно есть
  const customerName = products[0]?.customerName || 'не указано';
  doc.font('DejaVuSans').fontSize(12).text(`Для: ${customerName}`, 50, topY);
  
  doc.fontSize(12).text(`Дата: ${new Date().toLocaleDateString('ru-RU')}`, { align: 'right' });
  doc.moveDown(2);

  // --- Раздел Образец (фотографии) ---
  if (products[0]?.photos && products[0].photos.length > 0) {
    drawSection(doc, 'Образец', async () => {
      for (let i = 0; i < products[0].photos.length; i++) {
        const photoId = products[0].photos[i];
        try {
          const file = await telegram.getFile(photoId);
          const url = `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`;
          const photoData = await getImage(url);
          if (photoData) {
            // Определяем оптимальный размер для фото, чтобы они помещались и выглядели хорошо
            const maxPhotoWidth = 200;
            const maxPhotoHeight = 150;
            const currentX = doc.x;
            const currentY = doc.y;

            const image = doc.openImage(photoData);
            const aspectRatio = image.width / image.height;
            let width = maxPhotoWidth;
            let height = maxPhotoWidth / aspectRatio;

            if (height > maxPhotoHeight) {
              height = maxPhotoHeight;
              width = maxPhotoHeight * aspectRatio;
            }
            
            // Перенос строки, если фото не помещается на текущей строке
            if (currentX + width > doc.page.width - doc.page.margins.right) {
              doc.moveDown(Math.max(1, Math.ceil(height / doc.currentLineHeight())));
            }
            
            // Центрирование фото
            const imgX = doc.x + (doc.page.width - doc.page.margins.left - doc.page.margins.right - width) / 2;

            doc.image(photoData, imgX, doc.y, { width: width, height: height });
            doc.moveDown(0.5); // Отступ между фото
          }
        } catch (error) {
          console.error(`Не удалось загрузить фото ${photoId} для PDF:`, error);
          doc.font('DejaVuSans').fontSize(10).fillColor('red').text(`Не удалось загрузить фото ${i + 1}`);
        }
      }
    });
  }

  if (!Array.isArray(products) || products.length === 0) {
    throw new Error('Неполные данные продукта(ов) для генерации PDF. Ожидается массив продуктов.');
  }

  // Получаем курс один раз для всех расчетов
  const usdToKgsRate = await helpers.getUsdToKgsRate();
  if (!usdToKgsRate || usdToKgsRate === 1) { // Проверка, что курс загружен
     doc.font('DejaVuSans-Bold').fillColor('red').text('ВНИМАНИЕ: Курс USD не установлен! Расчет может быть неверным.', 50, doc.y);
     doc.moveDown();
  }

  for (let i = 0; i < products.length; i++) {
    const product = products[i];

    // Проверка наличия всех необходимых данных
    if (!product || !product.name || !product.category || !product.subcategory || 
        !product.fabric || typeof product.fabricAmount === 'undefined' || 
        typeof product.sewingCost === 'undefined' || typeof product.marginValue === 'undefined' || typeof product.marginType === 'undefined') {
      throw new Error(`Неполные данные продукта #${i + 1} для генерации PDF.`);
    }
    product.accessories = product.accessories || [];

    if (i > 0) {
      doc.addPage().rect(0, 0, doc.page.width, doc.page.height).fill(creamyBg).fillColor(darkText);
    }

    // --- Расчеты ---
    const fabricCost = Math.round(product.fabricAmount * product.fabric.price * usdToKgsRate);
    const accessoryCost = product.accessories.reduce((sum, acc) => sum + (acc.qty * acc.price), 0);
    const sewingCost = product.sewingCost || 0;
    const extraCosts = product.extraCosts || 0;
    
    // 1. Себестоимость материалов + пошив
    const costOfGoodsAndLabor = fabricCost + accessoryCost + sewingCost;

    let productionCostsDisplay = '';
    let productionCostsAmount = 0;
    
    // 2. Расчет Производственных расходов (наценки) ТОЛЬКО на себестоимость
    let subtotalAfterProductionCosts = costOfGoodsAndLabor; // Изначально это себестоимость

    if (product.marginType === 'percentage') {
      productionCostsAmount = costOfGoodsAndLabor * (product.marginValue / 100); // Наценка только на себестоимость
      subtotalAfterProductionCosts = costOfGoodsAndLabor + productionCostsAmount;
      productionCostsDisplay = `${Math.round(productionCostsAmount)} сом`;
    } else if (product.marginType === 'som') {
      productionCostsAmount = product.marginValue; // Наценка только на себестоимость
      subtotalAfterProductionCosts = costOfGoodsAndLabor + productionCostsAmount;
      productionCostsDisplay = `${product.marginValue} сом`;
    }

    // 3. Финальная сумма (после наценки, затем добавляем доп. расходы)
    const finalTotal = subtotalAfterProductionCosts + extraCosts; 

    
    // --- Отрисовка PDF ---
    doc.font('DejaVuSans-Bold').fontSize(16).fillColor(accentColor).text(`Изделие: "${product.name}"`);
    doc.font('DejaVuSans').fontSize(12).fillColor(lightText).text(`${product.category} > ${product.subcategory}`);
    doc.moveDown();

    drawSection(doc, 'Материалы', () => {
        doc.text(`Ткань:`);
        doc.text(`${product.fabric.name} (${product.fabricAmount} м)`, { indent: 20 });
        doc.text(`Цена за метр: ${product.fabric.price} $`, { indent: 20 });
        doc.text(`Стоимость ткани: ${fabricCost} сом`, { indent: 20 });
        if (product.accessories.length > 0) {
            doc.text(`Фурнитура:`);
            product.accessories.forEach(acc => {
                doc.text(`${acc.name} (${acc.qty} шт) = ${acc.qty * acc.price} сом`, { indent: 20 });
            });
            doc.text(`Стоимость фурнитуры: ${accessoryCost} сом`, { indent: 20 });
        } else {
            doc.text(`Фурнитура: не используется`);
        }
    });

    drawSection(doc, 'Работа', () => {
        doc.text(`Стоимость пошива: ${sewingCost} сом`);
        if (productionCostsAmount > 0) { // Проверка на случай 0% или 0 сом
          doc.text(`Производственные расходы: ${productionCostsDisplay}`);
        }
    });

    drawSection(doc, 'Итоги', () => {
        doc.text(`Себестоимость (материалы + работа): ${Math.round(subtotalAfterProductionCosts)} сом`);
        
        if (extraCosts > 0) { // Доп. расходы всегда последними
          doc.text(`Дополнительные расходы: ${extraCosts} сом`);
        }
    });

    doc.font('DejaVuSans-Bold').fontSize(16).fillColor(accentColor)
       .text(`ИТОГО: ${Math.round(finalTotal)} сом`, { align: 'right' });
  }

  // --- Подвал ---
  const bottom = doc.page.height - 70;
  doc.lineCap('butt').moveTo(50, bottom).lineTo(550, bottom).stroke(accentColor);
  doc.font('DejaVuSans').fontSize(8).fillColor(lightText)
     .text('Сгенерировано с помощью @shvei_calc_bot', 50, bottom + 10, { align: 'center' });

  doc.end();

  return new Promise((resolve, reject) => {
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

async function generateCommercialOfferPdf(products, outputPath, telegram, user) {
  const doc = new PDFDocument({ margin: 10, size: 'A4' });
  const stream = fs.createWriteStream(outputPath);
  doc.pipe(stream);

  // --- Шрифты и цвета ---
  doc.registerFont('DejaVuSans', path.join(__dirname, '../fonts/djsans/DejaVuSans.ttf'));
  doc.registerFont('DejaVuSans-Bold', path.join(__dirname, '../fonts/djsans/DejaVuSans-Bold.ttf'));

  // --- Фон ---
  doc.rect(0, 0, doc.page.width, doc.page.height).fill(creamyBg);
  doc.fillColor(darkText);

  // Функция для отрисовки футера страницы
  const drawPageFooter = (document) => {
    const bottomMargin = 30; // Отступ от нижнего края страницы
    const lineY = document.page.height - bottomMargin - 10;
    const textY = document.page.height - bottomMargin;

    document.lineCap('butt').moveTo(50, lineY).lineTo(document.page.width - 50, lineY).stroke(accentColor);
    document.font('DejaVuSans').fontSize(8).fillColor(lightText)
      .text('Сгенерировано с помощью @shvei_calc_bot', 50, textY, { align: 'center', width: document.page.width - 100 });
  };

  // Отрисовка футера для первой страницы
  drawPageFooter(doc);

  // Обработчик события добавления новой страницы
  doc.on('pageAdded', () => {
    doc.rect(0, 0, doc.page.width, doc.page.height).fill(creamyBg).fillColor(darkText);
    drawPageFooter(doc);
  });

  // --- Шапка Коммерческого предложения ---
  let topY = 40;
  const pageCenterX = doc.page.width / 2;
  const margin = 50;

  // Логотип/Фото профиля (по центру)
  let logoImage = null;
  if (user && user.photo_file_id && telegram) {
    try {
      const file = await telegram.getFile(user.photo_file_id);
      const url = `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`;
      logoImage = await getImage(url);
    } catch (error) {
      console.error('Не удалось загрузить фото профиля для коммерческого предложения:', error);
    }
  }

  if (logoImage) {
    const logoSize = 100;
    const logoX = pageCenterX - (logoSize / 2);
    doc.image(logoImage, logoX, topY, { width: logoSize, height: logoSize, fit: [logoSize, logoSize] });
    // topY += logoSize + 10; // Смещаем topY после логотипа
  }

  // Исполнитель
  const leftColumnX = margin;
  doc.font('DejaVuSans-Bold').fontSize(12).fillColor(darkText).text('Исполнитель:', leftColumnX, topY);
  doc.font('DejaVuSans').fontSize(12).fillColor(darkText).text(user.name || user.telegram_username || 'N/A', leftColumnX, doc.y);
  // Контактные данные пользователя
  if (user.phoneNumber) {
    doc.font('DejaVuSans').fontSize(10).fillColor(darkText).text(`Телефон: ${user.phoneNumber}`, leftColumnX, doc.y);
  }
  if (user.telegram_username) {
    doc.font('DejaVuSans').fontSize(10).fillColor(darkText).text(`Telegram: @${user.telegram_username}`, leftColumnX, doc.y);
  }
  doc.moveDown(0.5);

  // Информация о заказчике (справа)
  const rightColumnX = pageCenterX + 100;
  doc.font('DejaVuSans-Bold').fontSize(12).fillColor(darkText).text('Заказчик:', rightColumnX, topY);
  doc.font('DejaVuSans').fontSize(12).fillColor(darkText).text(`${products[0]?.customerName || 'N/A'}`, rightColumnX, doc.y);
  doc.moveDown(2);

  // Заголовок Коммерческое предложение
  doc.font('DejaVuSans-Bold').fontSize(20).fillColor(accentColor).text('Коммерческое предложение', margin, doc.y, { align: 'center', width: doc.page.width - 2 * margin });
  doc.moveDown(1);

  // Таблица
  const tableTop = doc.y;
  const itemPhotoWidth = 60; 
  const itemNameWidth = 110; 
  const itemFabricTypeWidth = 80; 
  const itemQtyWidth = 60; 
  const itemPriceWidth = 100; 
  const tableLeftX = margin;
  const rowHeight = 40;
  const cellPadding = 5;

  // Заголовки таблицы
  doc.font('DejaVuSans-Bold').fontSize(8); 
  doc.rect(tableLeftX, tableTop, itemPhotoWidth, rowHeight).fill(accentColor).stroke(darkText);
  doc.fillColor('white').text('Фото', tableLeftX, tableTop + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemPhotoWidth, align: 'center' });
  doc.rect(tableLeftX + itemPhotoWidth, tableTop, itemNameWidth, rowHeight).fill(accentColor).stroke(darkText);
  doc.fillColor('white').text('Название заказа', tableLeftX + itemPhotoWidth, tableTop + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemNameWidth, align: 'center' });
  doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth, tableTop, itemFabricTypeWidth, rowHeight).fill(accentColor).stroke(darkText);
  doc.fillColor('white').text('Ткань', tableLeftX + itemPhotoWidth + itemNameWidth, tableTop + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemFabricTypeWidth, align: 'center' });
  doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth, tableTop, itemQtyWidth, rowHeight).fill(accentColor).stroke(darkText);
  doc.fillColor('white').text('Кол-во', tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth, tableTop + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemQtyWidth, align: 'center' });
  doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth, tableTop, itemPriceWidth, rowHeight).fill(accentColor).stroke(darkText);
  doc.fillColor('white').text('Стоимость за ед.', tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth, tableTop + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemPriceWidth, align: 'center' });

  let currentY = tableTop + rowHeight;

  // Функция для проверки и перехода на новую страницу, если не хватает места
  function ensureSpace(doc, neededHeight) {
    const bottomMargin = 40;
    if (doc.y + neededHeight > doc.page.height - bottomMargin) {
      doc.addPage();
      drawPageFooter(doc);
    }
  }

  // Заполнение таблицы данными
  for (const product of products) {
    const photosToDraw = product.photos && product.photos.length > 0 ? product.photos : [null]; 
    for (let i = 0; i < photosToDraw.length; i++) {
      const photoId = photosToDraw[i];
      // Проверка места перед строкой (двойная высота строки + запас)
      ensureSpace(doc, rowHeight * 2 + 10);
      // Пагинация
      if (currentY + rowHeight * 2 > doc.page.height - doc.page.margins.bottom) {
        doc.addPage().rect(0, 0, doc.page.width, doc.page.height).fill(creamyBg).fillColor(darkText);
        drawPageFooter(doc);
        currentY = doc.page.margins.top;
        // Заголовки таблицы на новой странице
        doc.font('DejaVuSans-Bold').fontSize(8); 
        doc.rect(tableLeftX, currentY, itemPhotoWidth, rowHeight).fill(accentColor).stroke(darkText);
        doc.fillColor('white').text('Фото', tableLeftX, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemPhotoWidth, align: 'center' });
        doc.rect(tableLeftX + itemPhotoWidth, currentY, itemNameWidth, rowHeight).fill(accentColor).stroke(darkText);
        doc.fillColor('white').text('Название заказа', tableLeftX + itemPhotoWidth, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemNameWidth, align: 'center' });
        doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth, currentY, itemFabricTypeWidth, rowHeight).fill(accentColor).stroke(darkText);
        doc.fillColor('white').text('Ткань', tableLeftX + itemPhotoWidth + itemNameWidth, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemFabricTypeWidth, align: 'center' });
        doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth, currentY, itemQtyWidth, rowHeight).fill(accentColor).stroke(darkText);
        doc.fillColor('white').text('Кол-во', tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemQtyWidth, align: 'center' });
        doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth, currentY, itemPriceWidth, rowHeight).fill(accentColor).stroke(darkText);
        doc.fillColor('white').text('Стоимость за ед.', tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemPriceWidth, align: 'center' });
        currentY += rowHeight;
      }
      // Ячейки
      doc.rect(tableLeftX, currentY, itemPhotoWidth, rowHeight * 2).fill(creamyBg).stroke(darkText);
      doc.rect(tableLeftX + itemPhotoWidth, currentY, itemNameWidth, rowHeight * 2).fill(creamyBg).stroke(darkText);
      doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth, currentY, itemFabricTypeWidth, rowHeight * 2).fill(creamyBg).stroke(darkText);
      doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth, currentY, itemQtyWidth, rowHeight * 2).fill(creamyBg).stroke(darkText);
      doc.rect(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth, currentY, itemPriceWidth, rowHeight * 2).fill(creamyBg).stroke(darkText);
      // Фото
      if (photoId) {
        try {
          const file = await telegram.getFile(photoId);
          const url = `https://api.telegram.org/file/bot${process.env.BOT_TOKEN}/${file.file_path}`;
          const photoData = await getImage(url);
          if (photoData) {
            const photoCellWidth = itemPhotoWidth - 2 * cellPadding;
            const photoCellHeight = rowHeight * 2 - 2 * cellPadding;
            const photoSize = Math.min(photoCellWidth, photoCellHeight) * 0.9; 
            doc.image(photoData, tableLeftX + (itemPhotoWidth - photoSize) / 2, currentY + (rowHeight * 2 - photoSize) / 2, { width: photoSize, height: photoSize, fit: [photoSize, photoSize] });
          }
        } catch (error) {
          console.error(`Не удалось загрузить фото для коммерческого предложения:`, error);
          doc.font('DejaVuSans').fontSize(6).fillColor('red').text('Фото не загружено', tableLeftX + cellPadding, currentY + (rowHeight * 2 / 2) - doc.currentLineHeight() / 2, { width: itemPhotoWidth - 2 * cellPadding, align: 'center' });
        }
      }
      // Название заказа
      doc.font('DejaVuSans').fontSize(8).fillColor(darkText).text(product.name, tableLeftX + itemPhotoWidth + cellPadding, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemNameWidth - 2 * cellPadding, align: 'left' });
      // Ткань
      doc.font('DejaVuSans').fontSize(8).fillColor(darkText).text(product.fabric?.name || 'N/A', tableLeftX + itemPhotoWidth + itemNameWidth + cellPadding, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemFabricTypeWidth - 2 * cellPadding, align: 'center' });
      // Количество
      doc.font('DejaVuSans').fontSize(8).fillColor(darkText).text(product.minOrderQuantity || 'N/A', tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + cellPadding, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemQtyWidth - 2 * cellPadding, align: 'center' });
      // Стоимость за единицу
      const unitPrice = Math.round(product.finalTotal).toFixed(2);
      doc.font('DejaVuSans').fontSize(8).fillColor(darkText).text(`${unitPrice} сом`, tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth + cellPadding, currentY + rowHeight / 2 - doc.currentLineHeight() / 2, { width: itemPriceWidth - 2 * cellPadding, align: 'center' });
      currentY += rowHeight * 2; 
      // Разделительная линия между строками
      doc.lineCap('butt').moveTo(tableLeftX, currentY).lineTo(tableLeftX + itemPhotoWidth + itemNameWidth + itemFabricTypeWidth + itemQtyWidth + itemPriceWidth, currentY).stroke(lightText);
      doc.moveDown(5);
    }
  }

  // Описание и примечания (только для первого продукта)
  if (products[0]?.descriptionAndCharacteristics) {
    // Проверка места перед секцией (примерно 100px)
    ensureSpace(doc, 100);
    doc.moveDown(3);
    doc.font('DejaVuSans-Bold').fontSize(12).fillColor(darkText).text('Описание и примечания', margin, doc.y);
    doc.lineCap('round').moveTo(margin, doc.y).lineTo(doc.page.width - margin, doc.y).stroke(accentColor).moveDown(0.5);
    doc.font('DejaVuSans').fontSize(10).fillColor(darkText).text(
      products[0].descriptionAndCharacteristics,
      margin,
      doc.y,
      {
        width: doc.page.width - 2 * margin,
        align: 'left'
      }
    );
  }

  doc.moveDown(2); // Увеличенный отступ

  // Примечание о сроке действия
  doc.font('DejaVuSans-Bold').fontSize(10).fillColor(redColor).text('Данное предложение действительно в течение 3-х рабочих дней', margin, doc.y, { align: 'center', width: doc.page.width - 2 * margin });
  doc.moveDown(0.5);

  doc.end();

  return new Promise((resolve, reject) => {
    stream.on('finish', () => resolve(outputPath));
    stream.on('error', reject);
  });
}

module.exports = { generatePdf, generateCommercialOfferPdf };