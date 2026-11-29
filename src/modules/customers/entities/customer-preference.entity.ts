// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { CustomerPreferenceDefaultTripType } from '../enums/customers.enum';
import { CustomerProfile } from './customer-profile.entity';

/** Language and privacy preferences. Notification channel preferences live in notification_preferences. */
@Entity('customer_preferences')
export class CustomerPreference {
  @PrimaryColumn({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @ManyToOne(() => CustomerProfile, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'customer_id', foreignKeyConstraintName: 'fk_customer_preferences_customer_id' })
  customer: Relation<CustomerProfile>;

  @Column({ name: 'language', type: 'varchar', length: 10 })
  language: string;

  @Column({ name: 'analytics_opt_in', type: 'boolean' })
  analyticsOptIn: boolean;

  @Column({ name: 'location_sharing_opt_in', type: 'boolean' })
  locationSharingOptIn: boolean;

  @Column({ name: 'default_trip_type', type: 'text', nullable: true })
  defaultTripType: CustomerPreferenceDefaultTripType | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
