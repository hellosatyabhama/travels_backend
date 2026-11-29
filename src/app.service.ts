import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHello() {
    return {
      name: 'SB Travels API',
      version: '1.0',
      status: 'running',
    };
  }
}
