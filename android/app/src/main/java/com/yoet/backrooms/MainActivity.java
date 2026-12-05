package com.yoet.backrooms;

import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.DisplayCutout;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;

import androidx.activity.EdgeToEdge;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

/**
 * 后室 —— 手机横屏全屏运行。
 *
 * 1. 强制横向（sensorLandscape：允许左右翻转，不允许竖屏）
 * 2. 沉浸式全屏：隐藏状态栏和导航栏，从边缘上滑临时呼出
 * 3. 游戏期间保持屏幕常亮
 */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

        // 必须在 super.onCreate 之前设置：冷启动第一帧就是全屏，且铺到刘海/挖孔区域
        applyFullscreenFlags();

        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        applyCutoutMode();

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemBars();
        relaxMediaGesture();
    }

    /**
     * 第一帧就全屏。
     *
     * 注意：这里**不用** FLAG_LAYOUT_NO_LIMITS，它会让 WebView 按超出屏幕的尺寸布局，
     * 冷启动时算错视口，表现就是「要切一次后台才恢复正常比例」。
     * 用 WindowCompat 的 insets 方案，让内容真正铺进状态栏与导航栏区域。
     */
    private void applyFullscreenFlags() {
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().setBackgroundDrawableResource(android.R.color.black);

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    }

    /** 不避让刘海与挖孔：画面直接铺满 */
    private void applyCutoutMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyCutoutMode();
        hideSystemBars();
        // WebView 布局完成后再刷一次，避免冷启动第一帧尺寸不对
        getWindow().getDecorView().postDelayed(this::hideSystemBars, 120);
        getWindow().getDecorView().postDelayed(this::hideSystemBars, 600);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    /** WebView 默认要求用户手势才放行媒体，这里直接放开，避免 AudioContext 被静音 */
    private void relaxMediaGesture() {
        try {
            getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        } catch (Throwable ignored) {
            // 某些 WebView 版本没有该设置，忽略即可
        }
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());

        controller.hide(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout());
        controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
