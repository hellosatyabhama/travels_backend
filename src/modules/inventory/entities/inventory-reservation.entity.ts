// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { InventoryReservationStatus } from '../enums/inventory.enum';
import { AvailabilityBlock } from '../../availability/entities/availability-block.entity';
import { Booking } from '../../bookings/entities/booking.entity';
import { InventoryHold } from './inventory-hold.entity';
import { ServiceArea } from '../../service-areas/entities/service-area.entity';
import { Vehicle } from '../../vehicles/entities/vehicle.entity';
import { VehicleCategory } from '../../vehicle-categories/entities/vehicle-category.entity';

/** Confirmed category reservations, optionally bound to a concrete vehicle (availability block). */
@Entity('inventory_reservations')
export class InventoryReservation {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId: string;

  @ManyToOne(() => Booking, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'booking_id', foreignKeyConstraintName: 'fk_inventory_reservations_booking_id' })
  booking: Relation<Booking>;

  @Column({ name: 'hold_id', type: 'uuid', nullable: true })
  holdId: string | null;

  @ManyToOne(() => InventoryHold, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'hold_id', foreignKeyConstraintName: 'fk_inventory_reservations_hold_id' })
  hold: Relation<InventoryHold> | null;

  @Column({ name: 'service_area_id', type: 'uuid' })
  serviceAreaId: string;

  @ManyToOne(() => ServiceArea, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'service_area_id', foreignKeyConstraintName: 'fk_inventory_reservations_service_area_id' })
  serviceArea: Relation<ServiceArea>;

  @Column({ name: 'vehicle_category_id', type: 'uuid' })
  vehicleCategoryId: string;

  @ManyToOne(() => VehicleCategory, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'vehicle_category_id', foreignKeyConstraintName: 'fk_inventory_reservations_vehicle_category_id' })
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
  status: InventoryReservationStatus;

  @Column({ name: 'allocated_vehicle_id', type: 'uuid', nullable: true })
  allocatedVehicleId: string | null;

  @ManyToOne(() => Vehicle, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'allocated_vehicle_id', foreignKeyConstraintName: 'fk_inventory_reservations_allocated_vehicle_id' })
  allocatedVehicle: Relation<Vehicle> | null;

  @Column({ name: 'availability_block_id', type: 'uuid', nullable: true })
  availabilityBlockId: string | null;

  @ManyToOne(() => AvailabilityBlock, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'availability_block_id', foreignKeyConstraintName: 'fk_inventory_reservations_availability_block_id' })
  availabilityBlock: Relation<AvailabilityBlock> | null;

  @Column({ name: 'released_at', type: 'timestamptz', nullable: true })
  releasedAt: Date | null;

  @Column({ name: 'release_reason', type: 'varchar', length: 200, nullable: true })
  releaseReason: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
