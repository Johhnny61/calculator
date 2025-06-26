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
      return true;
    } catch (error) {
      logger.error('Failed to save fabrics to DB:', error);
      return false;
    }
  },

  loadCategoriesData: async (userId, catalogType = 'all') => {
    try {
      let categoriesQueryText = 'SELECT id, name, user_id FROM categories';
      let subcategoriesQueryText = 'SELECT id, name, category_id, user_id FROM subcategories';
      const queryParams = [];

      if (catalogType === 'my') {
        categoriesQueryText += ' WHERE user_id = $1';
        subcategoriesQueryText += ' WHERE user_id = $1 OR user_id IS NULL'; // Мои подкатегории и общие
        queryParams.push(userId);
      } else if (catalogType === 'global') {
        categoriesQueryText += ' WHERE user_id IS NULL';
        subcategoriesQueryText += ' WHERE user_id IS NULL'; // Только общие подкатегории
      } else { // 'all' - для калькулятора, который должен видеть все
        categoriesQueryText += ' WHERE user_id = $1 OR user_id IS NULL';
        subcategoriesQueryText += ' WHERE user_id = $1 OR user_id IS NULL';
        queryParams.push(userId);
      }

      const categoriesRes = await query(categoriesQueryText, queryParams);
      const subcategoriesRes = await query(subcategoriesQueryText, queryParams);

      return categoriesRes.rows.map(catRow => {
        const subcategories = subcategoriesRes.rows
          .filter(subcatRow => subcatRow.category_id === catRow.id && String(subcatRow.name || '').trim() !== '')
          .map(subcatRow => ({
            id: subcatRow.id,
            name: String(subcatRow.name),
            user_id: subcatRow.user_id,
          }));
        return {
          id: catRow.id,
          name: String(catRow.name),
          user_id: catRow.user_id,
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
      return { id: res.rows[0].id, name, price };
    } catch (error) {
      logger.error(`Failed to add fabric \"${name}\" to DB for user ${userId}:`, error);
      return null;
    }
  },

  updateFabric: async (id, name, price, userId) => {
    try {
      await query('UPDATE fabrics SET name = $1, price = $2 WHERE id = $3 AND user_id = $4', [name, price, id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to update fabric with ID ${id} in DB for user ${userId}:`, error);
      return false;
    }
  },

  deleteFabric: async (id, userId) => {
    try {
      await query('DELETE FROM fabrics WHERE id = $1 AND user_id = $2', [id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to delete fabric with ID ${id} from DB for user ${userId}:`, error);
      return false;
    }
  },

  addAccessory: async (name, price, userId) => {
    try {
      const res = await query('INSERT INTO accessories(name, price, user_id) VALUES($1, $2, $3) RETURNING id', [name, price, userId]);
      return { id: res.rows[0].id, name, price };
    } catch (error) {
      logger.error(`Failed to add accessory "${name}" to DB for user ${userId}:`, error);
      return null;
    }
  },

  updateAccessory: async (id, name, price, userId) => {
    try {
      await query('UPDATE accessories SET name = $1, price = $2 WHERE id = $3 AND user_id = $4', [name, price, id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to update accessory with ID ${id} in DB for user ${userId}:`, error);
      return false;
    }
  },

  deleteAccessory: async (id, userId) => {
    try {
      await query('DELETE FROM accessories WHERE id = $1 AND user_id = $2', [id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to delete accessory with ID ${id} from DB for user ${userId}:`, error);
      return false;
    }
  },

  // --- Категории и подкатегории ---
  addCategory: async (name, userId) => {
    try {
      const res = await query('INSERT INTO categories(name, user_id) VALUES($1, $2) RETURNING id', [name, userId]);
      return { id: res.rows[0].id, name };
    } catch (error) {
      logger.error(`Failed to add category "${name}" to DB for user ${userId}:`, error);
      return null;
    }
  },
  updateCategory: async (id, name, userId) => {
    try {
      await query('UPDATE categories SET name = $1 WHERE id = $2 AND user_id = $3', [name, id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to update category with ID ${id} in DB for user ${userId}:`, error);
      return false;
    }
  },
  deleteCategory: async (id, userId) => {
    try {
      await query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to delete category with ID ${id} from DB for user ${userId}:`, error);
      return false;
    }
  },
  addSubcategory: async (name, categoryId, userId) => {
    try {
      const res = await query('INSERT INTO subcategories(name, category_id, user_id) VALUES($1, $2, $3) RETURNING id', [name, categoryId, userId]);
      return { id: res.rows[0].id, name };
    } catch (error) {
      logger.error(`Failed to add subcategory "${name}" to DB for user ${userId}:`, error);
      return null;
    }
  },
  updateSubcategory: async (id, name, userId) => {
    try {
      await query('UPDATE subcategories SET name = $1 WHERE id = $2 AND user_id = $3', [name, id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to update subcategory with ID ${id} in DB for user ${userId}:`, error);
      return false;
    }
  },
  deleteSubcategory: async (id, userId) => {
    try {
      await query('DELETE FROM subcategories WHERE id = $1 AND user_id = $2', [id, userId]);
      return true;
    } catch (error) {
      logger.error(`Failed to delete subcategory with ID ${id} from DB for user ${userId}:`, error);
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
