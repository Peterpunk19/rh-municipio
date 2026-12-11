import type { Prisma, ZlinkEvent, EmployeeAttendance } from "@prisma/client";
export class ZlinkReview extends Error {}
type EmployeeForZlink = Prisma.EmployeeGetPayload<{include:{employee_ascriptions:true;employee_location:true;employee_attendance_type:{include:{attendance:true}};job_schedule_employee:{include:{start_day:true;end_day:true;start_hour:true;end_hour:true}};job_schedule_calendar:true}}>;
export type ZlinkPlan = {status:"READY"|"REVIEW";entry:ZlinkEvent|null;exit:ZlinkEvent|null;duplicates:{event:ZlinkEvent;dir:0|1}[];review:{reason:string;ids:string[]}[];employee:EmployeeForZlink;attendance:EmployeeAttendance|null;scheduleId:number;journeyDate:string} | {status:"NOOP";reason:string};
export function normalizeZlinkEvents(tx:Prisma.TransactionClient, options:{companyId:string;eventIds:string[];terminalSn?:string|null;locationId?:number|null;now?:number}):Promise<ZlinkPlan>;
export function summarizePlan(p:ZlinkPlan):{status:string;journeyDate?:string;entryId:string|null;exitId:string|null;duplicates:{id:string;isEntry:0|1}[];review:{reason:string;ids:string[]}[];reason?:string;entryUtc:Date|null;exitUtc:Date|null};
