import { Entity, PrimaryGeneratedColumn, Column, OneToMany, CreateDateColumn, UpdateDateColumn } from "typeorm";
import { VendorDocument } from "./vendor-document.entity";

@Entity()
export class Vendor {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  name!: string;

  @Column()
  vendorType!: string;

  @Column()
  category!: string;

  @Column()
  contactName!: string;

  @Column({ unique: true })
  contactEmail!: string;

  @Column()
  contactPhone!: string;

  @Column()
  operatingLocation!: string;

  @Column({ type: "float", default: 0.0 })
  rating!: number;

  @Column({ type: "float", default: 0.0 })
  rate!: number;

  @Column({ default: "ACTIVE" })
  currentStatus!: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ nullable: true })
  website?: string;

  @OneToMany(() => VendorDocument, (document) => document.vendor)
  documents!: VendorDocument[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
