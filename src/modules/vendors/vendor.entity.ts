import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from "typeorm";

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

  @Column({ default: "ACTIVE" })
  currentStatus!: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ nullable: true })
  website?: string;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
