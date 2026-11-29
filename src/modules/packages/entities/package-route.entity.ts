// @generated-by db-gen - do not edit by hand
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Route } from '../../routes/entities/route.entity';
import { TravelPackage } from './travel-package.entity';

/** Routes included in a package. */
@Entity('package_routes')
export class PackageRoute {
  @PrimaryColumn({ name: 'package_id', type: 'uuid' })
  packageId: string;

  @ManyToOne(() => TravelPackage, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'package_id', foreignKeyConstraintName: 'fk_package_routes_package_id' })
  package: Relation<TravelPackage>;

  @PrimaryColumn({ name: 'route_id', type: 'uuid' })
  routeId: string;

  @ManyToOne(() => Route, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'route_id', foreignKeyConstraintName: 'fk_package_routes_route_id' })
  route: Relation<Route>;

  @Column({ name: 'display_order', type: 'smallint' })
  displayOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
