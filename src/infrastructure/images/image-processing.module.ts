import { Module } from '@nestjs/common';
import { ProfileImageProcessor } from '../../modules/customers/media/image-processor';

/**
 * ONE shared instance of the sanitising image pipeline (sharp decode, EXIF/GPS stripping, re-encode). Its semaphore is the global
 * bound on concurrently decoded images, so customer profile pictures and vehicle photos draw from the same memory budget instead of
 * each module owning its own. Import this module; never list ProfileImageProcessor as a provider elsewhere.
 */
@Module({ providers: [ProfileImageProcessor], exports: [ProfileImageProcessor] })
export class ImageProcessingModule {}
