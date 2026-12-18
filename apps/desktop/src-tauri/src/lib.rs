mod app_lifecycle;
mod browser;
mod files;
mod fonts;
mod notifications;
mod profile_path;
mod server;
mod terminal;
mod tray;
mod windows;

use app_lifecycle::quit_app;
use browser::commands::*;
use files::{inspect_attachment_paths, open_path, read_local_image, select_paths};
use fonts::list_system_fonts;
use notifications::commands::*;
use server::commands::*;
use server::ServerProcess;
use terminal::{commands::*, TerminalSessions};
use windows::caption_window::{close_caption_window, open_caption_window};
use windows::pet_pointer::PetPointerTracking;
use windows::{commands::*, handle_window_event, show_stage_window};

pub fn run() -> std::process::ExitCode {
    let server = match ServerProcess::new() {
        Ok(server) => server,
        Err(_) => {
            return std::process::ExitCode::FAILURE;
        }
    };

    let application = tauri::Builder::default()
        // 第二实例只显示已有角色舞台, 不重复启动后端进程.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_stage_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // 管本地 Node.js 后端子进程的遥控器
        .manage(server)
        // 里面就一个布尔开关 open, 记录"系统文件选择框现在是不是正开着". 如果用户手快连点两次选文件, 第二次看到 open == true 就直接拒绝, 防止同时弹出一堆文件框.
        .manage(files::file_dialog::FileDialogState::default())
        // 里面是一张 HashMap, 存着用户在界面里打开的所有内置终端 (每个终端的伪终端进程和读写管道), 方便前端往指定终端发键盘输入、改终端尺寸, 以及退出应用时一次性全关掉
        .manage(TerminalSessions::new())
        // 桌宠窗口开启鼠标穿透后, 后台每 1/60 秒读一次系统鼠标坐标发给角色窗口. 这个结构体存着那个定时任务的句柄, 用来在重连时取消旧任务、退出时停掉它.
        .manage(PetPointerTracking::default())
        // TODO: 疑问: 我们是不是需要一个类似于终端管理的Web浏览器管理?
        .invoke_handler(tauri::generate_handler![
            connect_desktop_notifications,
            sync_interaction_notifications,
            show_session_completion,
            select_paths,
            inspect_attachment_paths,
            get_server_secret,
            get_server_port,
            list_system_fonts,
            set_always_on_top,
            set_passthrough,
            get_passthrough,
            start_pet_pointer,
            set_passthrough_controls_hovered,
            quit_app,
            open_main_window,
            hide_main_window,
            open_caption_window,
            close_caption_window,
            open_path,
            read_local_image,
            open_terminal,
            write_terminal,
            resize_terminal,
            close_terminal,
            close_session_terminals,
            open_browser,
            navigate_browser,
            browser_back,
            browser_forward,
            reload_browser,
            set_browser_bounds,
            set_browser_visible,
            close_browser,
        ])
        .setup(app_lifecycle::setup)
        .on_window_event(handle_window_event)
        .build(tauri::generate_context!());
    match application {
        Ok(application) => {
            application.run(app_lifecycle::handle_run_event);
            std::process::ExitCode::SUCCESS
        }
        Err(_) => std::process::ExitCode::FAILURE,
    }
}
