const { Pool } = require('pg');
const logger = require('./utils/logger'); // Убедитесь, что путь к вашему логгеру верен

// Используем переменную окружения для строки подключения
// Важно: на Railway вы добавите эту строку как переменную окружения DATABASE_URL
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  logger.error('DATABASE_URL environment variable is not set. Please set it to your PostgreSQL connection string.');
  process.exit(1); // Завершить процесс, если строка подключения не найдена
}

const pool = new Pool({
  connectionString: connectionString,
  ssl: {
    // Важно для Railway: требуется для безопасного соединения, так как Railway использует самоподписанные сертификаты
    // В production для собственных серверов рекомендуется использовать { ca: fs.readFileSync('path/to/ca-certificate.crt') }
    rejectUnauthorized: false
  }
});

pool.on('error', (err) => {
  logger.error('Unexpected error on idle client in DB pool', err);
  // Можно добавить более гранулярную обработку ошибок, но для критических ошибок лучше завершить процесс
  process.exit(-1);
});

async function query(text, params) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    // logger.info('Executed DB query', { text, duration, rows: res.rowCount });
    return res;
  } catch (err) {
    logger.error('Error executing DB query', { text, params, error: err.message });
    throw err; // Пробрасываем ошибку дальше для обработки в вызывающем коде
  }
}

module.exports = {
  query,
  pool, // Экспортируем pool на случай, если нужны прямые операции (например, транзакции)
};
