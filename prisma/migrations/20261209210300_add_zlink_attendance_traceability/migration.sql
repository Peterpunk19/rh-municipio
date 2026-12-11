-- AlterTable
ALTER TABLE `ZlinkEvent` ADD COLUMN `employee_attendance_id` INTEGER NULL,
    ADD COLUMN `processed_at` DATETIME(3) NULL,
    ADD COLUMN `processing_reason` TEXT NULL;

-- CreateIndex
CREATE INDEX `ZlinkEvent_employee_attendance_id_idx` ON `ZlinkEvent`(`employee_attendance_id`);

-- AddForeignKey
ALTER TABLE `ZlinkEvent` ADD CONSTRAINT `ZlinkEvent_employee_attendance_id_fkey` FOREIGN KEY (`employee_attendance_id`) REFERENCES `EmployeeAttendance`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
