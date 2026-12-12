// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import type { CustomerProfileProfileStatus } from '../enums/customers.enum';
import { StoredFile } from '../../uploads/entities/stored-file.entity';
import { User } from '../../users/entities/user.entity';

/** Customer domain profile linked 1:1 to a centralised user. No credentials stored here. */
@Entity('customer_profiles')
export class CustomerProfile {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'user_id', foreignKeyConstraintName: 'fk_customer_profiles_user_id' })
  user: Relation<User>;

  @Column({ name: 'profile_status', type: 'text' })
  profileStatus: CustomerProfileProfileStatus;

  @Column({ name: 'alternate_contact_name', type: 'varchar', length: 150, nullable: true })
  alternateContactName: string | null;

  @Column({ name: 'alternate_contact_phone', type: 'varchar', length: 16, nullable: true })
  alternateContactPhone: string | null;

  @Column({ name: 'date_of_birth', type: 'date', nullable: true })
  dateOfBirth: string | null;

  @Column({ name: 'marketing_opt_in', type: 'boolean' })
  marketingOptIn: boolean;

  @Column({ name: 'deletion_requested_at', type: 'timestamptz', nullable: true })
  deletionRequestedAt: Date | null;

  @Column({ name: 'profile_photo_file_id', type: 'uuid', nullable: true })
  profilePhotoFileId: string | null;

  @ManyToOne(() => StoredFile, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'profile_photo_file_id', foreignKeyConstraintName: 'fk_customer_profiles_profile_photo_file_id' })
  profilePhotoFile: Relation<StoredFile> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;
}
