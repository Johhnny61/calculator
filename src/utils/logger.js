const fs = require('fs');
const path = require('path');

const logFilePath = path.join(__dirname, '../../logs/bot.log');

// Убедимся, что директория для логов существует
const logDir = path.dirname(logFilePath);
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// Функция для записи логов в файл
function writeLogToFile(level, message, context = {}) {
  const timestamp = new Date().toISOString();
  const logEntry = JSON.stringify({ timestamp, level, message, context });
  fs.appendFile(logFilePath, logEntry + '\n', (err) => {
    if (err) {
      console.error('Failed to write log to file:', err);
    }
  });
}

const logger = {
  info: (message, context = {}) => {
    console.log(`INFO: ${message}`, context);
    // writeLogToFile('INFO', message, context);
  },
  warn: (message, context = {}) => {
    console.warn(`WARN: ${message}`, context);
    // writeLogToFile('WARN', message, context);
  },
  error: (message, error = {}, context = {}) => {
    console.error(`ERROR: ${message}`, error, context);
    // writeLogToFile('ERROR', message, { error: error.message || error.toString(), stack: error.stack, ...context });
  },
  // Для отслеживания кликов и событий
  event: (userId, eventType, eventData = {}) => {
    const message = `User ${userId} triggered event: ${eventType}`;
    console.log(`EVENT: ${message}`, eventData);
    // writeLogToFile('EVENT', message, { userId, eventType, ...eventData });
  }
};

module.exports = logger; 