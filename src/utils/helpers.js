const logger = require('./logger');
const { Markup } = require('telegraf');
const fs = require('fs');
const path = require('path');

const fabricsPath = path.join(__dirname, '../data/fabrics.json');

const helpers = {
  loadFabricsData: () => {
    try {
      const data = fs.readFileSync(fabricsPath, 'utf8');
      return JSON.parse(data);
    } catch (e) {
      if (e.code === 'ENOENT') {
        logger.warn('Файл fabrics.json не найден, возвращаю пустой массив.');
        return [];
      } else {
        logger.error('Ошибка при загрузке fabrics.json:', e);
        return [];
      }
    }
  },

  getSessionState(ctx) {
    if (!ctx.session.calc) ctx.session.calc = {};
    return ctx.session.calc;
  },

  validateInput(ctx, input, field) {
    const num = parseFloat(input.replace(',', '.'));
    if (isNaN(num)) {
      logger.event(ctx.from.id, 'VALIDATION_FAILED', { field, input });
      throw new Error(`Некорректное значение для ${field}`);
    }
    logger.event(ctx.from.id, 'INPUT_ACCEPTED', { field, value: num });
    return num;
  },

  calculateTotal(state) {
    const fabricCost = state.fabricAmount * state.fabric.price;
    
    // Суммируем стоимость всех выбранных аксессуаров
    const accessoryCost = state.accessories.reduce((sum, acc) => sum + (acc.qty * acc.price), 0);

    const total = fabricCost + accessoryCost + state.sewingCost;
    const withMargin = total * (1 + state.margin / 100);
    
    logger.event(state._userId, 'CALCULATION', { 
      fabricCost, 
      accessoryCost, 
      total: Math.round(withMargin) 
    });
    
    return Math.round(withMargin);
  },

  // Универсальная функция безопасного редактирования сообщения
  async safeEdit(ctx, text, extra) {
    const messageToEdit = ctx.scene.state.mainMessage;

    if (messageToEdit && typeof messageToEdit === 'object' && 'message_id' in messageToEdit) {
      try {
        await ctx.telegram.editMessageText(
          ctx.chat.id,
          messageToEdit.message_id,
          undefined, // inline_message_id is undefined for regular messages
          text,
          extra
        );
      } catch (e) {
        // Если редактирование не удалось (например, сообщение удалено), отправляем новое
        logger.error('Не удалось отредактировать существующее сообщение, отправляю новое:', e);
        const newMsg = await ctx.reply(text, extra);
        ctx.scene.state.mainMessage = newMsg; // Обновляем mainMessage на новое
      }
    } else {
      // Если mainMessage нет или оно недействительно, отправляем новое сообщение
      logger.warn('Не найдено действительное mainMessage, отправляю новое сообщение.');
      const newMsg = await ctx.reply(text, extra);
      ctx.scene.state.mainMessage = newMsg;
    }
  }
};

module.exports = helpers;
