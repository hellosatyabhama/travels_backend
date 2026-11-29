import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { existsSync } from 'node:fs';
import { databaseOptions } from './database.config';
import { envValidationSchema } from '../config/env.validation';

if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

const { error, value } = envValidationSchema.validate(
  process.env,
  { abortEarly: false },
);

if (error) {
  throw new Error(error.message);
}

const config = new ConfigService(value);

export default new DataSource(databaseOptions(config));
