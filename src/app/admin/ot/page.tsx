"use client";

import MovedToHumanSoftNotice from "@/components/MovedToHumanSoftNotice";

export default function DisabledAdminOtPage() {
    return (
        <MovedToHumanSoftNotice
            isAdmin
            moduleTitle="ระบบจัดการและอนุมัติคำขอ OT"
            description="การยื่นคำขอทำงานล่วงเวลา (OT) และการอนุมัติชั่วโมง OT ย้ายไปดำเนินการบนระบบ HumanSoft แล้ว เพื่อให้เชื่อมต่อกับการคำนวณงวดเงินเดือนโดยตรง"
        />
    );
}
