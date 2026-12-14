import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

export class VehiclePhotoDto {
  @ApiProperty() id: string;
  @ApiProperty() vehicleId: string;
  @ApiProperty({ description: '1-based display order inside the gallery.' }) position: number;
  @ApiProperty({ description: 'Exactly one photo per vehicle (when the gallery is not empty) is primary.' }) isPrimary: boolean;
  @ApiProperty({ enum: ['image/jpeg', 'image/png'] }) mimeType: string;
  @ApiProperty() sizeBytes: number;
  @ApiProperty() width: number;
  @ApiProperty() height: number;
  @ApiProperty({ description: 'SHA-256 of the stored (sanitised) bytes. Never a storage path.' }) sha256: string;
  @ApiProperty() createdAt: string;
}

export class VehiclePhotoListDto {
  @ApiProperty({ type: [VehiclePhotoDto], description: 'Ordered by position.' }) items: VehiclePhotoDto[];
  @ApiProperty({ description: 'Configured gallery limit per vehicle.' }) maxPhotos: number;
}

export class ReorderPhotosDto {
  @ApiProperty({ type: [String], description: 'EVERY photo id of the vehicle exactly once, in the new order.' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ArrayUnique() @IsUUID('all', { each: true })
  photoIds: string[];
}
