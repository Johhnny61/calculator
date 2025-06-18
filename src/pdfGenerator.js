const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

// Функция для генерации одного PDF, который может содержать несколько расчетов
function generatePdf(products, outputPath) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument();
      const stream = fs.createWriteStream(outputPath);

      doc.registerFont('dejavu', path.join(__dirname, '../fonts/djsans/DejaVuSans.ttf'));
      doc.font('dejavu');

      doc.pipe(stream);

      if (!Array.isArray(products) || products.length === 0) {
        throw new Error('Неполные данные продукта(ов) для генерации PDF. Ожидается массив продуктов.');
      }

      products.forEach((product, index) => {
        // Проверка наличия всех необходимых данных для каждого продукта
        if (!product || !product.name || !product.category || !product.subcategory || 
            !product.fabric || typeof product.fabricAmount === 'undefined' || 
            typeof product.sewingCost === 'undefined' || typeof product.marginValue === 'undefined' || typeof product.marginType === 'undefined') {
          throw new Error(`Неполные данные продукта #${index + 1} для генерации PDF.`);
        }
        if (!product.accessories || !Array.isArray(product.accessories)) {
          product.accessories = []; 
        }

        if (index > 0) {
          doc.addPage(); // Добавляем новую страницу для каждого следующего расчета
        }

        doc.fontSize(18).text(`Коммерческое предложение - ${product.fabric.name}`, { align: 'center' }).moveDown();

        doc.fontSize(12).text(`Изделие: ${product.name}`);
        doc.text(`Категория: ${product.category} > ${product.subcategory}`);
        doc.text(`Ткань: ${product.fabric.name} (${product.fabric.price} сом/м)`);
        doc.text(`Расход ткани: ${product.fabricAmount} м`);
        doc.text(`Стоимость ткани: ${product.fabric.price * product.fabricAmount} сом`);
        
        let totalAccessoryCost = 0;
        if (product.accessories && product.accessories.length > 0) {
          product.accessories.forEach(acc => {
            if (acc && acc.name && typeof acc.qty !== 'undefined' && typeof acc.price !== 'undefined') {
              const accessoryLine = `Фурнитура: ${acc.name} × ${acc.qty} шт = ${acc.price * acc.qty} сом`;
              doc.text(accessoryLine);
              totalAccessoryCost += acc.price * acc.qty;
            }
          });
        } else {
          doc.text('Фурнитура: Нет');
        }

        doc.text(`Пошив: ${product.sewingCost} сом`);
        
        const totalBeforeMargin = (product.fabric.price * product.fabricAmount + totalAccessoryCost + product.sewingCost);

        let marginAmount;
        let marginDisplay;

        if (product.marginType === 'percentage') {
          const marginPercentage = product.marginValue;
          marginAmount = totalBeforeMargin * (marginPercentage / 100);
          marginDisplay = `${marginPercentage}% (${Math.round(marginAmount)} сом)`;
        } else if (product.marginType === 'som') {
          marginAmount = product.marginValue;
          const marginPercentage = (totalBeforeMargin === 0) ? 0 : (marginAmount / totalBeforeMargin) * 100;
          marginDisplay = `${Math.round(marginAmount)} сом (${marginPercentage.toFixed(2)}%)`;
        } else {
          marginAmount = 0;
          marginDisplay = '0%';
        }

        doc.text(`Маржа: ${marginDisplay}`);
        
        const total = totalBeforeMargin + marginAmount;
        doc.text(`Итоговая стоимость: ${Math.round(total)} сом`);
        doc.moveDown();
      });

      doc.end();

      stream.on('finish', () => resolve(outputPath));
      stream.on('error', (err) => reject(err));
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = generatePdf;