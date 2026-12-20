import type { MigrationSpec } from '../types';
import { m01 } from './m01-identity';
import { m02, m03, m04 } from './m02-m04';
import { m05 } from './m05-fleet';
import { m06, m07 } from './m06-m07';
import { m08, m09 } from './m08-m09';
import { m10, m11 } from './m10-m11';
import { m12, m13 } from './m12-m13';
import { m14, m15, m16 } from './m14-m16';
import { m17 } from './m17-finance';

export const MIGRATIONS: MigrationSpec[] = [m01, m02, m03, m04, m05, m06, m07, m08, m09, m10, m11, m12, m13, m14, m15, m16, m17];
