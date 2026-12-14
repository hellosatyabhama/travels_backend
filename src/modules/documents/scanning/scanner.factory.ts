import { Provider } from '@nestjs/common';
import { DocumentConfig } from '../document.config';
import { ClamAvScanner } from './clamav-scanner';
import { MALWARE_SCANNER, MalwareScanner } from './malware-scanner';
import { TestScanner, UnconfiguredScanner } from './test-and-unconfigured-scanners';

export function buildScanner(cfg: DocumentConfig): MalwareScanner {
  switch (cfg.scannerProvider) {
    case 'clamav': return new ClamAvScanner(cfg.clamav);
    case 'test':
      // Second line of defence (environment validation already rejects it): a test double must never judge real documents.
      if (cfg.isProduction) throw new Error('DOCUMENT_SCANNER_PROVIDER=test is not allowed in production');
      return new TestScanner();
    default: return new UnconfiguredScanner();
  }
}

export const scannerProvider: Provider = { provide: MALWARE_SCANNER, inject: [DocumentConfig], useFactory: buildScanner };
