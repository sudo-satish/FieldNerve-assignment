import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn, UpdateDateColumn } from "typeorm";
import { Vendor } from "./vendor.entity";

@Entity()
export class VendorDocument {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  vendorId!: number;

  @Column()
  documentType!: string;

  @Column({ nullable: true })
  documentNumber?: string;

  @Column({ default: "PENDING" })
  status!: string;

  @Column({ type: "timestamp", nullable: true })
  expiryDate?: Date;

  @Column({ nullable: true })
  fileName?: string;

  @Column({ nullable: true })
  fileUrl?: string;

  @ManyToOne(() => Vendor, (vendor) => vendor.documents, { onDelete: "CASCADE" })
  @JoinColumn({ name: "vendorId" })
  vendor!: Vendor;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
