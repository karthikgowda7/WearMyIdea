import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export async function GET() {
    try {
        const whitePath = path.join(process.cwd(), "public", "mockups", "white-tshirt.png");
        const blackPath = path.join(process.cwd(), "public", "mockups", "black-tshirt.png");
        
        fs.copyFileSync(whitePath, blackPath);
        
        return NextResponse.json({ success: true, message: "Copied successfully" });
    } catch (error: any) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
