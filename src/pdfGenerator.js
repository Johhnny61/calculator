const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const helpers = require('./utils/helpers'); // Подключаем хелперы для курса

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

// Асинхронная функция для генерации PDF
async function generatePdf(products, outputPath, telegram, user) {
  const doc = new PDFDocument({ margin: 50, size: 'A4' });
  const stream = fs.createWriteStream(outputPath);
  doc.pipe(stream);

  // --- Шрифты и цвета ---
  doc.registerFont('DejaVuSans', path.join(__dirname, '../fonts/djsans/DejaVuSans.ttf'));
  doc.registerFont('DejaVuSans-Bold', path.join(__dirname, '../fonts/djsans/DejaVuSans-Bold.ttf'));
  const creamyBg = '#FDF5E6';
  const darkText = '#2C3E50';
  const lightText = '#7F8C8D';
  const accentColor = '#2980B9';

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
    doc.circle(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2).clip(); // Обрезаем по кругу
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

    const drawSection = (title, content) => {
        doc.font('DejaVuSans-Bold').fontSize(14).fillColor(darkText).text(title);
        doc.lineCap('round').moveTo(50, doc.y).lineTo(550, doc.y).stroke(accentColor).moveDown(0.5);
        doc.font('DejaVuSans').fontSize(12).fillColor(darkText);
        content();
        doc.moveDown();
    };
    
    drawSection('Материалы', () => {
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

    drawSection('Работа', () => {
        doc.text(`Стоимость пошива: ${sewingCost} сом`);
        if (productionCostsAmount > 0) { // Проверка на случай 0% или 0 сом
          doc.text(`Производственные расходы: ${productionCostsDisplay}`);
        }
    });

    drawSection('Итоги', () => {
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

module.exports = generatePdf;