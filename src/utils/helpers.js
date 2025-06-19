const logger = require('./logger');
const { Markup } = require('telegraf');
const { query } = require('../db');

const helpers = {
  getUsdToKgsRate: async () => {
    try {
      const res = await query('SELECT rate FROM usd_rate ORDER BY updated_at DESC LIMIT 1');
      if (res.rows.length > 0) {
        const usdRate = parseFloat(res.rows[0].rate);
        if (isNaN(usdRate) || usdRate <= 0) {
          logger.error('Fetched USD rate from DB is invalid or zero.', res.rows[0].rate);
          return 1;
        }
        logger.info(`Fetched USD to KGS rate from DB: ${usdRate}`);
        return usdRate;
      } else {
        logger.warn('No USD to KGS rate found in DB. Returning default 1.');
        return 1;
      }
    } catch (error) {
      logger.error('Error fetching USD to KGS rate from DB:', error);
      return 1;
    }
  },

  setUsdToKgsRate: async (rate) => {
    try {
      await query('INSERT INTO usd_rate(rate) VALUES($1)', [rate]);
      logger.info(`USD to KGS rate set to: ${rate}`);
      return true;
    } catch (error) {
      logger.error(`Failed to set USD to KGS rate to ${rate} in DB:`, error);
      return false;
    }
  },

  loadFabricsData: async (userId, catalogType = 'all') => {
    try {
      let queryText = 'SELECT id, name, price FROM fabrics';
      const queryParams = [];

      if (catalogType === 'my') {
        queryText += ' WHERE user_id = $1';
        queryParams.push(userId);
      } else if (catalogType === 'global') {
        queryText += ' WHERE user_id IS NULL';
      } else { // 'all'
        queryText += ' WHERE user_id = $1 OR user_id IS NULL';
        queryParams.push(userId);
      }

      const res = await query(queryText, queryParams);
      return res.rows.map(row => ({
        id: row.id,
        name: String(row.name),
        price: parseFloat(row.price)
      })).filter(fab => fab.name.trim() !== '' && !isNaN(fab.price));
    } catch (error) {
      logger.error('Failed to load fabrics from DB:', error);
      return [];
    }
  },

  saveFabricsData: async (fabrics) => {
    try {
      await query('DELETE FROM fabrics');
      for (const fab of fabrics) {
        await query('INSERT INTO fabrics(id, name, price) VALUES($1, $2, $3)', [
          fab.id,
          fab.name,
          fab.price
        ]);
      }
      logger.info('Fabrics saved to DB.');
      return true;
    } catch (error) {
      logger.error('Failed to save fabrics to DB:', error);
      return false;
    }
  },

  loadCategoriesData: async () => {
    try {
      const categoriesRes = await query('SELECT id, name FROM categories');
      const subcategoriesRes = await query('SELECT id, name, category_id FROM subcategories');

      return categoriesRes.rows.map(catRow => {
        const subcategories = subcategoriesRes.rows
          .filter(subcatRow => subcatRow.category_id === catRow.id && String(subcatRow.name || '').trim() !== '')
          .map(subcatRow => ({
            id: subcatRow.id,
            name: String(subcatRow.name)
          }));
        return {
          id: catRow.id,
          name: String(catRow.name),
          subcategories: subcategories
        };
      }).filter(cat => String(cat.name || '').trim() !== '');
    } catch (error) {
      logger.error('Failed to load categories from DB:', error);
      return [];
    }
  },

  loadAccessoriesData: async (userId, catalogType = 'all') => {
    try {
      let queryText = 'SELECT id, name, price FROM accessories';
      const queryParams = [];

      if (catalogType === 'my') {
        queryText += ' WHERE user_id = $1';
        queryParams.push(userId);
      } else if (catalogType === 'global') {
        queryText += ' WHERE user_id IS NULL';
      } else { // 'all'
        queryText += ' WHERE user_id = $1 OR user_id IS NULL';
        queryParams.push(userId);
      }
      
      const res = await query(queryText, queryParams);
      return res.rows.map(row => ({
        id: row.id,
        name: String(row.name),
        price: parseFloat(row.price)
      })).filter(acc => acc.name.trim() !== '' && !isNaN(acc.price));
    } catch (error) {
      logger.error('Failed to load accessories from DB:', error);
      return [];
    }
  },

  saveAccessoriesData: async (accessories) => {
    try {
      await query('DELETE FROM accessories');
      for (const acc of accessories) {
        await query('INSERT INTO accessories(id, name, price) VALUES($1, $2, $3)', [
          acc.id,
          acc.name,
          acc.price
        ]);
      }
      logger.info('Accessories saved to DB.');
      return true;
    } catch (error) {
      logger.error('Failed to save accessories to DB:', error);
      return false;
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

  calculateTotal: async (state) => {
    const usdToKgsRate = await helpers.getUsdToKgsRate();

    const fabricCost = state.fabricAmount * state.fabric.price * usdToKgsRate;
    
    const accessoryCost = state.accessories.reduce((sum, acc) => sum + (acc.qty * acc.price), 0);

    const total = fabricCost + accessoryCost + state.sewingCost;
    const withMargin = total * (1 + state.margin / 100);
    
    logger.event(state._userId, 'CALCULATION', { 
      fabricCost: Math.round(fabricCost),
      accessoryCost: Math.round(accessoryCost), 
      total: Math.round(withMargin) 
    });
    
    return Math.round(withMargin);
  },

  async safeEdit(ctx, text, extra) {
    const messageToEdit = ctx.scene?.state?.mainMessage || ctx.session?.mainMessage;

    if (messageToEdit && typeof messageToEdit === 'object' && 'message_id' in messageToEdit) {
      try {
        // Если сообщение содержит медиа, его нельзя отредактировать в текстовое.
        // Поэтому мы его удаляем и будем отправлять новое.
        if (messageToEdit.photo || messageToEdit.document || messageToEdit.video) {
          await ctx.deleteMessage(messageToEdit.message_id);
        } else {
          // Это текстовое сообщение, пробуем его отредактировать.
          const editedMsg = await ctx.telegram.editMessageText(
            ctx.chat.id,
            messageToEdit.message_id,
            undefined,
            text,
            extra
          );
          const newMsg = typeof editedMsg === 'object' ? editedMsg : { ...messageToEdit };
          if (ctx.session) ctx.session.mainMessage = newMsg;
          if (ctx.scene) ctx.scene.state.mainMessage = newMsg;
          return newMsg;
        }
      } catch (e) {
        if (e.description && e.description.includes('message is not modified')) {
          return messageToEdit;
        }
        logger.error('Ошибка при редактировании/удалении старого сообщения, отправляю новое:', e.message);
      }
    }

    // Отправляем новое сообщение, если старое не найдено, не может быть отредактировано или было удалено.
    const newMsg = await ctx.reply(text, extra);
    if (ctx.session) ctx.session.mainMessage = newMsg;
    if (ctx.scene) ctx.scene.state.mainMessage = newMsg;
    return newMsg;
  },

  addFabric: async (name, price, userId) => {
    try {
      const res = await query('INSERT INTO fabrics(name, price, user_id) VALUES($1, $2, $3) RETURNING id', [name, price, userId]);
      logger.info(`Fabric \"${name}\" added to DB for user ${userId} with ID: ${res.rows[0].id}`);
      return { id: res.rows[0].id, name, price };
    } catch (error) {
      logger.error(`Failed to add fabric \"${name}\" to DB for user ${userId}:`, error);
      return null;
    }
  },

  updateFabric: async (id, name, price, userId) => {
    try {
      await query('UPDATE fabrics SET name = $1, price = $2 WHERE id = $3 AND user_id = $4', [name, price, id, userId]);
      logger.info(`Fabric with ID ${id} updated in DB for user ${userId}.`);
      return true;
    } catch (error) {
      logger.error(`Failed to update fabric with ID ${id} in DB for user ${userId}:`, error);
      return false;
    }
  },

  deleteFabric: async (id, userId) => {
    try {
      await query('DELETE FROM fabrics WHERE id = $1 AND user_id = $2', [id, userId]);
      logger.info(`Fabric with ID ${id} deleted from DB for user ${userId}.`);
      return true;
    } catch (error) {
      logger.error(`Failed to delete fabric with ID ${id} from DB for user ${userId}:`, error);
      return false;
    }
  },

  resetFabricsToDefault: async (userId) => {
    try {
      await query('DELETE FROM fabrics WHERE user_id = $1', [userId]);

      const globalFabricsRes = await query('SELECT name, price FROM fabrics WHERE user_id IS NULL');
      const defaultFabrics = globalFabricsRes.rows;

      for (const fab of defaultFabrics) {
        await query('INSERT INTO fabrics(name, price, user_id) VALUES($1, $2, $3) ON CONFLICT (name, user_id) DO NOTHING', [fab.name, fab.price, userId]);
      }
      logger.info(`Fabrics for user ${userId} reset to default.`);
      return true;
    } catch (error) {
      logger.error(`Failed to reset fabrics for user ${userId}:`, error);
      return false;
    }
  },

  addAccessory: async (name, price, userId) => {
    try {
      const res = await query('INSERT INTO accessories(name, price, user_id) VALUES($1, $2, $3) RETURNING id', [name, price, userId]);
      logger.info(`Accessory \"${name}\" added to DB for user ${userId} with ID: ${res.rows[0].id}`);
      return { id: res.rows[0].id, name, price };
    } catch (error) {
      logger.error(`Failed to add accessory \"${name}\" to DB for user ${userId}:`, error);
      return null;
    }
  },

  updateAccessory: async (id, name, price, userId) => {
    try {
      await query('UPDATE accessories SET name = $1, price = $2 WHERE id = $3 AND user_id = $4', [name, price, id, userId]);
      logger.info(`Accessory with ID ${id} updated in DB for user ${userId}.`);
      return true;
    } catch (error) {
      logger.error(`Failed to update accessory with ID ${id} in DB for user ${userId}:`, error);
      return false;
    }
  },

  deleteAccessory: async (id, userId) => {
    try {
      await query('DELETE FROM accessories WHERE id = $1 AND user_id = $2', [id, userId]);
      logger.info(`Accessory with ID ${id} deleted from DB for user ${userId}.`);
      return true;
    } catch (error) {
      logger.error(`Failed to delete accessory with ID ${id} from DB for user ${userId}:`, error);
      return false;
    }
  },

  resetAccessoriesToDefault: async (userId) => {
    try {
      await query('DELETE FROM accessories WHERE user_id = $1', [userId]);
      const defaultAccessories = require('../../data/default_accessories.json');
      for (const acc of defaultAccessories) {
        await query('INSERT INTO accessories(name, price, user_id) VALUES($1, $2, $3)', [acc.name, acc.price, userId]);
      }
      logger.info(`Accessories for user ${userId} have been reset to default.`);
      return true;
    } catch (error) {
      logger.error(`Failed to reset accessories for user ${userId}:`, error);
      return false;
    }
  },
};

// Меняем экспорт, чтобы safeEdit можно было импортировать отдельно
const { safeEdit, ...rest } = helpers;

module.exports = {
  ...rest,
  safeEdit
};
