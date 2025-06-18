require('dotenv').config(); // Добавляем для загрузки переменных окружения
const { query } = require('./src/db');
const logger = require('./src/utils/logger'); // Исправленный путь к logger.js


async function createUsdRateTable() {
    const createTableSql = `
        CREATE TABLE IF NOT EXISTS usd_rate (
            id SERIAL PRIMARY KEY,
            rate NUMERIC(10, 4) NOT NULL,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
    `;

    try {
        await query(createTableSql);
        console.log('Таблица usd_rate успешно создана или уже существует.');
    } catch (error) {
        console.error('Ошибка при создании таблицы usd_rate:', error);
    }
}

// Вызываем функцию при запуске файла
createUsdRateTable();