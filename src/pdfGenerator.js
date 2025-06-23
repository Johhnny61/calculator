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
    doc.image(logoImage, pageCenterX - 40, topY, { width: 80, align: 'center' });
    topY += 100; // Увеличиваем отступ после логотипа, чтобы было место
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
    let totalBeforeMargin = fabricCost + accessoryCost + sewingCost;

    let marginText = '';
    let total = totalBeforeMargin;
    if (product.marginType === 'percentage') {
      total = total * (1 + product.marginValue / 100);
      marginText = `${product.marginValue}%`;
    } else if (product.marginType === 'som') {
      total = total + product.marginValue;
      marginText = `${product.marginValue} сом`;
    }
    
    // Добавляем доп. расходы после расчета маржи
    total += extraCosts;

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
        doc.text(`Ткань: ${product.fabric.name} (${product.fabricAmount} м)`);
        doc.text(`Цена за метр: ${product.fabric.price} USD`, { indent: 20 });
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
        doc.text(`Производственные расходы: ${marginText}`);
    });

    drawSection('Итоги', () => {
        doc.text(`Себестоимость (материалы + работа): ${totalBeforeMargin} сом`);
        
        if (extraCosts > 0) {
          doc.text(`Дополнительные расходы: ${extraCosts} сом`);
        }
    });

    doc.font('DejaVuSans-Bold').fontSize(16).fillColor(accentColor)
       .text(`ИТОГО: ${Math.round(total)} сом`, { align: 'right' });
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