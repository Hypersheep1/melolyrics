/**
 * [INPUT]: 窗口像素尺寸、圆角半径、平滑系数、四角取色与目标分层窗口句柄。
 * [OUTPUT]: SquircleGeometry 生成 Apple G2 连续曲率多边形区域（CreateSquircleRgn）并渲染 8-bit 抗锯齿角帽位图上传至分层窗口。
 * [POS]: 从 PlayerCorners.cs 拆分出的几何与 GDI+ 渲染层，仅在 UI 线程调用。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

static class SquircleGeometry
{
    const int ULW_ALPHA = 2;
    const byte AC_SRC_OVER = 0;
    const byte AC_SRC_ALPHA = 1;

    [StructLayout(LayoutKind.Sequential)] internal struct PointInt { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct SizeInt { public int cx, cy; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BlendFunction { public byte BlendOp, BlendFlags, SourceConstantAlpha, AlphaFormat; }

    [DllImport("user32")] static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32")] static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("user32")] static extern bool UpdateLayeredWindow(IntPtr hwnd, IntPtr hdcDst, ref PointInt pptDst, ref SizeInt psize, IntPtr hdcSrc, ref PointInt pptSrc, int crKey, ref BlendFunction pblend, int dwFlags);
    [DllImport("gdi32")] static extern IntPtr CreatePolygonRgn(PointInt[] pts, int count, int fillMode);
    [DllImport("gdi32")] static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32")] static extern IntPtr CreateCompatibleDC(IntPtr hdc);
    [DllImport("gdi32")] static extern bool DeleteDC(IntPtr hdc);
    [DllImport("gdi32")] static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);

    struct SquircleParams
    {
        public double r, p, a, b, c, d, arcOff, angleTheta, angleBeta;
    }

    static SquircleParams ComputeSquircle(double w, double h, double radiusPx, double smooth)
    {
        double half = Math.Min(w, h) / 2.0;
        double r = Math.Max(1.0, Math.Min(radiusPx, half));
        double p = Math.Min((1.0 + smooth) * r, half);
        double angleBeta, angleAlpha;
        if (r <= half / 2.0)
        {
            angleBeta = 90.0 * (1.0 - smooth);
            angleAlpha = 45.0 * smooth;
        }
        else
        {
            double diff = (r - half / 2.0) / (half / 2.0);
            angleBeta = 90.0 * (1.0 - smooth * (1.0 - diff));
            angleAlpha = 45.0 * smooth * (1.0 - diff);
        }
        double rad = Math.PI / 180.0;
        double angleTheta = (90.0 - angleBeta) / 2.0;
        double p3ToP4 = r * Math.Tan((angleTheta / 2.0) * rad);
        double circLen = Math.Sin((angleBeta / 2.0) * rad) * r * Math.Sqrt(2.0);
        double c = p3ToP4 * Math.Cos(angleAlpha * rad);
        double d = c * Math.Tan(angleAlpha * rad);
        double b = (p - circLen - c - d) / 3.0;
        double a = 2.0 * b;
        double arcOff = p - a - b - c;
        return new SquircleParams {
            r = r, p = p, a = a, b = b, c = c, d = d, arcOff = arcOff,
            angleTheta = angleTheta, angleBeta = angleBeta
        };
    }

    internal static IntPtr CreateSquircleRgn(int width, int height, double radiusPx, double smooth)
    {
        if (width < 4 || height < 4) return IntPtr.Zero;
        double w = width, h = height;
        var q = ComputeSquircle(w, h, radiusPx, smooth);
        double rad = Math.PI / 180.0;
        double thetaRad = q.angleTheta * rad;

        var pts = new List<PointInt>(256);
        Action<double, double> add = (x, y) => {
            int ix = (int)Math.Round(x);
            int iy = (int)Math.Round(y);
            if (pts.Count == 0 || pts[pts.Count - 1].X != ix || pts[pts.Count - 1].Y != iy)
                pts.Add(new PointInt { X = ix, Y = iy });
        };

        Action<double, double, double, double, double, double, double, double> cubic = (x0, y0, x1, y1, x2, y2, x3, y3) => {
            const int steps = 14;
            for (int i = 1; i <= steps; i++)
            {
                double t = (double)i / steps, u = 1.0 - t;
                double x = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
                double y = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
                add(x, y);
            }
        };

        Action<double, double, double, double> arc = (cx, cy, startRad, endRad) => {
            const int steps = 14;
            for (int i = 1; i <= steps; i++)
            {
                double ang = startRad + (endRad - startRad) * i / steps;
                add(cx + q.r * Math.Cos(ang), cy + q.r * Math.Sin(ang));
            }
        };

        add(q.p, 0);
        add(w - q.p, 0);
        cubic(w - q.p, 0, w - q.p + q.a, 0, w - q.p + q.a + q.b, 0, w - q.arcOff, q.d);
        arc(w - q.r, q.r, -Math.PI / 2.0 + thetaRad, -thetaRad);
        cubic(w - q.d, q.arcOff, w, q.p - q.a - q.b, w, q.p - q.a, w, q.p);

        add(w, h - q.p);
        cubic(w, h - q.p, w, h - q.p + q.a, w, h - q.p + q.a + q.b, w - q.d, h - q.arcOff);
        arc(w - q.r, h - q.r, thetaRad, Math.PI / 2.0 - thetaRad);
        cubic(w - q.arcOff, h - q.d, w - q.p + q.a + q.b, h, w - q.p + q.a, h, w - q.p, h);

        add(q.p, h);
        cubic(q.p, h, q.p - q.a, h, q.p - q.a - q.b, h, q.arcOff, h - q.d);
        arc(q.r, h - q.r, Math.PI / 2.0 + thetaRad, Math.PI - thetaRad);
        cubic(q.d, h - q.arcOff, 0, h - q.p + q.a + q.b, 0, h - q.p + q.a, 0, h - q.p);

        add(0, q.p);
        cubic(0, q.p, 0, q.p - q.a, 0, q.p - q.a - q.b, q.d, q.arcOff);
        arc(q.r, q.r, Math.PI + thetaRad, 1.5 * Math.PI - thetaRad);
        cubic(q.arcOff, q.d, q.p - q.a - q.b, 0, q.p - q.a, 0, q.p, 0);

        return pts.Count >= 4 ? CreatePolygonRgn(pts.ToArray(), pts.Count, 1) : IntPtr.Zero;
    }

    static GraphicsPath BuildTopLeftCornerPath(double ox, double oy, double span, double radiusPx, double smooth)
    {
        var q = ComputeSquircle(span, span, radiusPx, smooth);
        var gp = new GraphicsPath();
        gp.AddLine((float)ox, (float)(oy + span), (float)ox, (float)(oy + q.p));
        gp.AddBezier(
            (float)ox, (float)(oy + q.p),
            (float)ox, (float)(oy + q.p - q.a),
            (float)ox, (float)(oy + q.p - q.a - q.b),
            (float)(ox + q.d), (float)(oy + q.arcOff));
        gp.AddArc((float)ox, (float)oy, (float)(2.0 * q.r), (float)(2.0 * q.r), (float)(180.0 + q.angleTheta), (float)q.angleBeta);
        gp.AddBezier(
            (float)(ox + q.arcOff), (float)(oy + q.d),
            (float)(ox + q.p - q.a - q.b), (float)oy,
            (float)(ox + q.p - q.a), (float)oy,
            (float)(ox + q.p), (float)oy);
        gp.AddLine((float)(ox + q.p), (float)oy, (float)(ox + span), (float)oy);
        gp.AddLine((float)(ox + span), (float)oy, (float)(ox + span), (float)(oy + span));
        gp.CloseFigure();
        return gp;
    }

    internal static void RenderCornerCap(IntPtr hwnd, int idx, int sz, double radiusPx, double holeExtraRadius, double smooth, Color fill, int dstX, int dstY)
    {
        if (hwnd == IntPtr.Zero || sz < 8) return;
        double span = sz + 120.0;
        double lum = (0.299 * fill.R + 0.587 * fill.G + 0.114 * fill.B) / 255.0;
        Color rim = lum > 0.55 ? Color.FromArgb(24, 0, 0, 0) : Color.FromArgb(26, 255, 255, 255);

        using (var bmp = new Bitmap(sz, sz, PixelFormat.Format32bppPArgb))
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            if (idx == 1) { g.TranslateTransform(sz, 0); g.ScaleTransform(-1, 1); }
            else if (idx == 2) { g.TranslateTransform(0, sz); g.ScaleTransform(1, -1); }
            else if (idx == 3) { g.TranslateTransform(sz, sz); g.ScaleTransform(-1, -1); }

            using (var gpOuter = BuildTopLeftCornerPath(0.0, 0.0, span, radiusPx, smooth))
            using (var gpHole = BuildTopLeftCornerPath(1.0, 1.0, span - 2.0, radiusPx + holeExtraRadius, smooth))
            using (var gpCrescent = new GraphicsPath(FillMode.Alternate))
            using (var brush = new SolidBrush(fill))
            {
                gpCrescent.AddPath(gpOuter, false);
                gpCrescent.AddPath(gpHole, false);
                g.FillPath(brush, gpCrescent);
            }

            using (var gpRim = BuildTopLeftCornerPath(0.5, 0.5, span - 1.0, Math.Max(1.0, radiusPx - 0.5), smooth))
            using (var pen = new Pen(rim, 1.0f))
            {
                g.DrawPath(pen, gpRim);
            }

            g.ResetTransform();
            FadeCapTails(bmp, idx, sz);
            UploadLayeredBitmap(hwnd, bmp, dstX, dstY);
        }
    }

    static void FadeCapTails(Bitmap bmp, int idx, int sz)
    {
        var rect = new Rectangle(0, 0, sz, sz);
        var data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppPArgb);
        try
        {
            int stride = data.Stride;
            byte[] buf = new byte[stride * sz];
            Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            const int fade = 5;
            for (int y = 0; y < sz; y++)
            {
                int dy = (idx == 0 || idx == 1) ? (sz - 1 - y) : y;
                for (int x = 0; x < sz; x++)
                {
                    int dx = (idx == 0 || idx == 2) ? (sz - 1 - x) : x;
                    if (dx >= fade && dy >= fade) continue;
                    double fx = dx < fade ? (double)dx / fade : 1.0;
                    double fy = dy < fade ? (double)dy / fade : 1.0;
                    double f = Math.Min(fx, fy);
                    int off = y * stride + x * 4;
                    buf[off] = (byte)(buf[off] * f);
                    buf[off + 1] = (byte)(buf[off + 1] * f);
                    buf[off + 2] = (byte)(buf[off + 2] * f);
                    buf[off + 3] = (byte)(buf[off + 3] * f);
                }
            }
            Marshal.Copy(buf, 0, data.Scan0, buf.Length);
        }
        finally { bmp.UnlockBits(data); }
    }

    static void UploadLayeredBitmap(IntPtr hwnd, Bitmap bmp, int x, int y)
    {
        IntPtr screenDc = GetDC(IntPtr.Zero);
        if (screenDc == IntPtr.Zero) return;
        IntPtr memDc = CreateCompatibleDC(screenDc);
        IntPtr hBmp = IntPtr.Zero;
        IntPtr oldBmp = IntPtr.Zero;
        try
        {
            if (memDc == IntPtr.Zero) return;
            hBmp = bmp.GetHbitmap(Color.FromArgb(0));
            oldBmp = SelectObject(memDc, hBmp);
            var ptDst = new PointInt { X = x, Y = y };
            var ptSrc = new PointInt { X = 0, Y = 0 };
            var size = new SizeInt { cx = bmp.Width, cy = bmp.Height };
            var blend = new BlendFunction { BlendOp = AC_SRC_OVER, BlendFlags = 0, SourceConstantAlpha = 255, AlphaFormat = AC_SRC_ALPHA };
            UpdateLayeredWindow(hwnd, screenDc, ref ptDst, ref size, memDc, ref ptSrc, 0, ref blend, ULW_ALPHA);
        }
        finally
        {
            if (oldBmp != IntPtr.Zero && memDc != IntPtr.Zero) SelectObject(memDc, oldBmp);
            if (hBmp != IntPtr.Zero) DeleteObject(hBmp);
            if (memDc != IntPtr.Zero) DeleteDC(memDc);
            ReleaseDC(IntPtr.Zero, screenDc);
        }
    }
}
