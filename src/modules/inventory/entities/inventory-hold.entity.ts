// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { InventoryHoldStatus } from '../enums/inventory.enum';
import { Booking } from '../../bookings/entities/booking.entity';
import { BookingChangeRequest } from '../../booking-changes/entities/booking-change-request.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Temporary category-capacity holds placed at checkout; expire automatically. */
@Entity('inventory_holds')
export class InventoryHold {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_inventory_holds_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'service_area_id', type: 'uuid' })
  serviceAreaId: string;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_inventory_holds_service_area_id' })
  serviceArea: Relation<ServiceArea>;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_inventory_holds_vehicle_category_id' })
  vehicleCategory: Relation<VehicleCategory>;

  @Column({ name: 'units', type: 'smallint' })
  units: number;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt: Date;

  @Column({ name: 'ends_at', type: 'timestamptz' })
  endsAt: Date;

  @Column({ name: 'period', type: 'tstzrange', insert: false, update: false })
  period: string;

  @Column({ name: 'status', type: 'text' })
  status: InventoryHoldStatus;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'change_request_id', type: 'uuid', nullable: true })
  changeRequestId: string | null;

  @ManyToOne(() => BookingChangeRequest, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'change_request_id', foreignKeyConstraintName: 'fk_inventory_holds_change_request_id' })
  changeRequest: Relation<BookingChangeRequest> | null;

  @Column({ name: 'converted_at', type: 'timestamptz', nullable: true })
  convertedAt: Date | null;

  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
