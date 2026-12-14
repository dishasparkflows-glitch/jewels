const mongoose = require('mongoose');
const { MONGODB_URI } = require('./constants');
const { installMongooseTenantHook } = require('../db/tenantModels');

// Install unified metaPlugin + dynamic tenant connection proxy hook before any models register
installMongooseTenantHook();

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(MONGODB_URI);
    console.log(`✅ Master MongoDB Connected: ${conn.connection.host} (${conn.connection.name})`);
    return conn;
  } catch (error) {
    console.error(`❌ Master MongoDB Connection Error: ${error.message}`);
    process.exit(1);
  }
};

const getMasterConnection = () => mongoose.connection;

module.exports = connectDB;
module.exports.connectDB = connectDB;
module.exports.getMasterConnection = getMasterConnection;
