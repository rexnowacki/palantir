#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import "Export.h"
#import "Spotify.h"

@interface Palantir : NSObject <NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate>
@property(strong) NSWindow *timerWindow;
@property(strong) NSWindow *miniWindow;
@property(strong) NSURL *page;
@end

@implementation Palantir

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    NSMenu *bar = [[NSMenu alloc] init];
    NSMenuItem *appItem = [bar addItemWithTitle:@"palantir" action:nil keyEquivalent:@""];
    appItem.submenu = [[NSMenu alloc] initWithTitle:@"palantir"];
    [appItem.submenu addItemWithTitle:@"Hide palantir" action:@selector(hide:) keyEquivalent:@"h"];
    [appItem.submenu addItemWithTitle:@"Quit palantir" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenuItem *edit = [bar addItemWithTitle:@"Edit" action:nil keyEquivalent:@""];
    edit.submenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [edit.submenu addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [edit.submenu addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [edit.submenu addItem:[NSMenuItem separatorItem]];
    [edit.submenu addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [edit.submenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [edit.submenu addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [edit.submenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenuItem *windows = [bar addItemWithTitle:@"Window" action:nil keyEquivalent:@""];
    windows.submenu = [[NSMenu alloc] initWithTitle:@"Window"];
    [windows.submenu addItemWithTitle:@"Minimize" action:@selector(performMiniaturize:) keyEquivalent:@"m"];
    [windows.submenu addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    NSApp.mainMenu = bar;
    NSApp.windowsMenu = windows.submenu;

    self.page = [NSBundle.mainBundle URLForResource:@"index" withExtension:@"html" subdirectory:@"site"];
    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    [configuration.userContentController addScriptMessageHandlerWithReply:[[Spotify alloc] initWithPage:self.page]
        contentWorld:WKContentWorld.pageWorld name:@"palantirSpotify"];
    [configuration.userContentController addScriptMessageHandlerWithReply:[[ChronicleExport alloc] initWithPage:self.page]
        contentWorld:WKContentWorld.pageWorld name:@"palantirExport"];
    WKWebView *timer = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
    self.timerWindow = [self windowForView:timer mini:NO];
    [timer loadFileURL:self.page allowingReadAccessToURL:self.page.URLByDeletingLastPathComponent];
    [self.timerWindow makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

- (NSWindow *)windowForView:(WKWebView *)view mini:(BOOL)mini {
    NSRect rect = mini ? NSMakeRect(0, 0, 320, 320) : NSMakeRect(0, 0, 1040, 660);
    NSWindow *window = [[NSWindow alloc] initWithContentRect:rect
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    NSString *version = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    window.title = mini ? @"palantir mini-player" : (version.length ? [NSString stringWithFormat:@"palantir v%@", version] : @"palantir");
    window.contentMinSize = mini ? NSMakeSize(260, 260) : NSMakeSize(360, 400);
    window.releasedWhenClosed = NO;
    window.delegate = self;
    view.UIDelegate = self;
    view.navigationDelegate = self;
    window.contentView = view;
    [window center];
    if (mini) {
        window.level = NSFloatingWindowLevel;
        window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
    }
    [window setFrameAutosaveName:mini ? @"PalantirMini" : @"PalantirTimer"];
    return window;
}

- (BOOL)isTimerURL:(NSURL *)url {
    return url.isFileURL && [url.URLByStandardizingPath.path isEqualToString:self.page.URLByStandardizingPath.path];
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    BOOL allowed = [self isTimerURL:action.request.URL] || [action.request.URL.absoluteString isEqualToString:@"about:blank"];
    decisionHandler(allowed ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
    forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if (webView != self.timerWindow.contentView || ![self isTimerURL:action.request.URL]) return nil;
    if (self.miniWindow) {
        [self.miniWindow makeKeyAndOrderFront:nil];
        return nil;
    }
    WKWebView *mini = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:configuration];
    self.miniWindow = [self windowForView:mini mini:YES];
    [self.miniWindow makeKeyAndOrderFront:nil];
    return mini;
}

- (void)webViewDidClose:(WKWebView *)webView {
    if (webView == self.miniWindow.contentView) [self.miniWindow close];
}

- (void)windowWillClose:(NSNotification *)notification {
    if (notification.object == self.timerWindow) {
        [self.miniWindow close];
    } else if (notification.object == self.miniWindow) {
        // Detach the child page so its opener sees window.closed when reopened.
        self.miniWindow.contentView = nil;
        self.miniWindow = nil;
        [self.timerWindow makeKeyAndOrderFront:nil];
    }
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }

@end

int main(void) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        __attribute__((objc_precise_lifetime)) Palantir *delegate = [[Palantir alloc] init];
        app.delegate = delegate;
        [app run];
    }
    return 0;
}
